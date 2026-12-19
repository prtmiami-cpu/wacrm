import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(join(process.cwd(), "supabase", "migrations", name), "utf8").replace(/\s+/g, " ");

describe("081 team chat migration (RF03 isolation)", () => {
  const sql = read("081_team_chat.sql");

  it("enables RLS and scopes reads to account members", () => {
    expect(sql).toMatch(/ALTER TABLE public\.team_messages ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/FOR SELECT USING \(is_account_member\(account_id\)\)/);
  });

  it("only lets members post as themselves", () => {
    expect(sql).toMatch(/FOR INSERT WITH CHECK \( author_id = auth\.uid\(\) AND is_account_member\(account_id\) \)/);
  });

  it("has no UPDATE policy (messages are immutable)", () => {
    expect(sql).not.toMatch(/FOR UPDATE/);
  });

  it("is published to realtime", () => {
    expect(sql).toMatch(/ALTER PUBLICATION supabase_realtime ADD TABLE public\.team_messages/);
  });
});

describe("080 billing migration", () => {
  const sql = read("080_billing_asaas.sql");

  it("keeps every billing column out of reach of the browser client", () => {
    for (const col of [
      "plan_status",
      "trial_ends_at",
      "past_due_since",
      "plan_id",
      "billing_method",
      "asaas_customer_id",
      "asaas_subscription_id",
    ]) {
      expect(sql).toContain(`NEW.${col} IS DISTINCT FROM OLD.${col}`);
    }
    expect(sql).toMatch(/current_user = 'authenticated'/);
  });

  it("makes billing_events service-role only", () => {
    expect(sql).toMatch(/ALTER TABLE public\.billing_events ENABLE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/CREATE POLICY/);
  });
});
