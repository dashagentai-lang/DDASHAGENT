export type ActionOption = {
  action: string;
  label: string;
  risk: "LOW" | "MEDIUM" | "HIGH";
};

export const ACTION_OPTIONS: ActionOption[] = [
  { action: "issue_refund", label: "Issue refund", risk: "HIGH" },
  { action: "payout", label: "Payout", risk: "HIGH" },
  { action: "disburse_loan", label: "Disburse loan", risk: "HIGH" },
  { action: "kyc_override", label: "KYC override", risk: "HIGH" },
  { action: "credit_limit_change", label: "Credit limit change", risk: "HIGH" },
  { action: "change_credit_limit", label: "Change credit limit", risk: "HIGH" },
  { action: "credit_limit_increase", label: "Credit limit increase", risk: "HIGH" },
  { action: "update_bank_account", label: "Update bank account", risk: "HIGH" },
  { action: "close_account", label: "Close account", risk: "HIGH" },
  { action: "write_off", label: "Write off", risk: "HIGH" },
  { action: "send_collections_message", label: "Send collections message", risk: "MEDIUM" },
  { action: "settle_account", label: "Settle account", risk: "MEDIUM" },
  { action: "verify_identity", label: "Verify identity", risk: "MEDIUM" },
  { action: "request_document", label: "Request document", risk: "LOW" },
  { action: "update_customer_profile", label: "Update customer profile", risk: "MEDIUM" },
  { action: "payment_reminder", label: "Payment reminder", risk: "LOW" },
  { action: "read_account", label: "Read account", risk: "LOW" },
  { action: "create_customer", label: "Create customer", risk: "LOW" },
  { action: "verify_document", label: "Verify document", risk: "LOW" },
];

export const ACTION_CATALOG_NAMES = ACTION_OPTIONS.map((option) => option.action);
