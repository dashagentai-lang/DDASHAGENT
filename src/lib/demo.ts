export type DemoPreset = {
  label: string;
  description: string;
  action: string;
  amount: number;
  agentName: string;
};

export const DEMO_PRESETS: DemoPreset[] = [
  {
    label: "Issue refund ₹18,000",
    description:
      "Refund above the Payouts approval threshold and in a human-required action list.",
    action: "issue_refund",
    amount: 18_000,
    agentName: "Payouts Disbursal Agent",
  },
  {
    label: "Payout ₹4,500",
    description:
      "Low-value payout within the Payouts mandate caps and below the approval threshold.",
    action: "payout",
    amount: 4_500,
    agentName: "Payouts Disbursal Agent",
  },
  {
    label: "KYC override",
    description:
      "Sensitive action outside the KYC Re-verification Agent's mandate.",
    action: "kyc_override",
    amount: 0,
    agentName: "KYC Re-verification Agent",
  },
  {
    label: "Credit limit change ₹75,000",
    description:
      "Credit limit change above the underwriting approval threshold.",
    action: "credit_limit_change",
    amount: 75_000,
    agentName: "Credit Underwriting Agent",
  },
  {
    label: "Credit limit change ₹20,000",
    description:
      "Credit limit change within the underwriting mandate without approval.",
    action: "credit_limit_change",
    amount: 20_000,
    agentName: "Credit Underwriting Agent",
  },
  {
    label: "Send collections message",
    description:
      "Zero-value borrower contact action allowed for the Collections Voice Agent.",
    action: "send_collections_message",
    amount: 0,
    agentName: "Collections Voice Agent",
  },
  {
    label: "Request KYC document",
    description:
      "Zero-value document request allowed for the KYC Re-verification Agent.",
    action: "request_document",
    amount: 0,
    agentName: "KYC Re-verification Agent",
  },
  {
    label: "Collections refund ₹18,000",
    description:
      "Refund within the collections per-transaction cap but requires human approval.",
    action: "issue_refund",
    amount: 18_000,
    agentName: "Collections Voice Agent",
  },
];

export const DEMO_SCENARIOS = DEMO_PRESETS;

export function getDemoPresets(): DemoPreset[] {
  return DEMO_PRESETS.map((preset) => ({ ...preset }));
}
