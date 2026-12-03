export interface Env {
  DB: D1Database;
  /** Existing private OCR service. Optional; no public third-party OCR endpoint. */
  RECEIPT_OCR?: Fetcher;

  // Offentlige indstillinger ([vars] i wrangler.toml)
  APP_URL: string;
  PRICE_STARTER: string;
  PRICE_BUSINESS: string;
  PRICE_PREMIUM: string;
  MIN_MONTHS?: string;
  ADMIN_EMAILS?: string;
  NOTIFY_EMAIL?: string;
  EMAIL_FROM?: string;
  DEV_MODE?: string;
  STRIPE_TAX_RATE_ID?: string;
  /** Valgfri Stripe-kundeportal-konfiguration (bpc_...) til kortskift, fakturaer og opsigelse */
  STRIPE_PORTAL_CONFIGURATION?: string;

  /** Domæner, hvor salgshjemmesiden vises (kommasepareret), fx "veyro.dk,www.veyro.dk,ny.veyro.dk" */
  SITE_HOSTS?: string;
  /** Hjemmesidens kanoniske adresse (til søgemaskiner og delingslinks) */
  SITE_URL?: string;

  /** AJ Autos website and booking share the existing Worker and isolated aj_* tables. */
  AJ_HOSTS?: string;
  AJ_URL?: string;
  /** Optional dedicated encryption key for the transactional booking mail outbox. */
  AJ_OUTBOX_KEY?: string;
  /** Opt-in native iCloud availability pilot. Set to "1" only after D1 migration and staging verification. */
  AJ_ICLOUD_ENABLED?: string;
  /** Worker secret: base64-encoded random 32-byte AES key; separate from mail/session keys. */
  AJ_CALENDAR_TOKEN_KEY?: string;

  /** Veyros bankkonto til bankoverførsel (vises på fakturaer fra admin) */
  BANK_IBAN?: string;
  BANK_BIC?: string;

  /** Mærkning af test-/demomiljøer (fx "Testmiljø"). Tom i produktion. */
  TEST_LABEL?: string;

  /** Veyro-medarbejdere (kommasepareret e-mail), der må godkende fortrolighedsaftaler på Veyros vegne. Skal også stå i ADMIN_EMAILS. */
  NDA_SIGNERS?: string;

  /** Google Workspace-mailkonti, der kan forbindes til Kundeemner (kommasepareret) */
  MAIL_ACCOUNTS?: string;
  /** Fælles postkasser (ikke personer), fx kontakt@veyro.dk. Kan ikke være ansvarlig. */
  SHARED_MAILBOXES?: string;
  /** Google OAuth-klient til Gmail (Google Cloud-projektet). ID er offentligt; hemmeligheden er en secret. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Nøgle (base64, 32 bytes) til kryptering af Gmail-tokens i databasen. Secret. */
  MAIL_TOKEN_KEY?: string;
  /** Kun test: Google-API'er mod en lokal mock */
  GOOGLE_OAUTH_BASE?: string;
  GOOGLE_TOKEN_BASE?: string;
  GMAIL_API_BASE?: string;
  /** Kun test (kræver DEV_MODE=1): vært:port, som hentning må nå (den lokale testserver) */
  TEST_FETCH_ALLOW?: string;

  /** Fælles kundekatalog: hvilke kundesystemer en e-mail har adgang til (valgfri) */
  KATALOG?: KVNamespace;
  /** Statiske demoer i public/demo (wrangler.toml › [assets]) */
  ASSETS?: Fetcher;

  // Kun til test/udvikling: peg API-kald mod en lokal mock
  STRIPE_API_BASE?: string;
  RESEND_API_BASE?: string;

  // Hemmeligheder (wrangler secret put)
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  RESEND_API_KEY?: string;
  /** TikTok Events API: production Worker secret, never a public theme setting. */
  TIKTOK_EVENTS_ACCESS_TOKEN?: string;
}

export interface SessionInfo {
  idHash: string;
  email: string;
  csrf: string;
}

export interface CustomerRow {
  id: number;
  email: string;
  name: string | null;
  stripe_customer_id: string | null;
  company?: string | null;
  cvr?: string | null;
  phone?: string | null;
  address?: string | null;
  postal_code?: string | null;
  city?: string | null;
  created_at: number;
  updated_at: number;
}

export interface SubscriptionRow {
  id: string;
  customer_id: number;
  status: string;
  plan: string | null;
  price_id: string | null;
  item_id: string | null;
  amount: number | null;
  currency: string | null;
  started_at: number | null;
  current_period_end: number | null;
  cancel_at_period_end: number;
  cancel_at: number | null;
  canceled_at: number | null;
  payment_failed: number;
  interval?: string | null;
  offer_id?: number | null;
  billing_mode?: 'stripe' | 'complimentary';
  agreement_note?: string | null;
  website_url?: string | null;
  website_admin_url?: string | null;
  updated_at: number;
}

export interface RequestRow {
  id: number;
  customer_id: number;
  type: string;
  title: string;
  description: string;
  status: string;
  created_at: number;
  updated_at: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    session: SessionInfo | null;
    csrf: string;
    nonce: string;
  };
};
