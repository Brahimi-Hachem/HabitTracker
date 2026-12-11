// Public Supabase values, safe to ship in the client (RLS protects the data).
// Never add a service_role key or DB password here.
export const SUPABASE_URL = 'https://sesnlqtagesnsxzzcfkj.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_7urJUMq3Vx5-ALd7-awpkg_OdgIMD6X';
// Web Push public key (VAPID). Public by design; the private key lives only in Supabase secrets.
export const VAPID_PUBLIC_KEY = 'BMJhXGgYCl6Am39g-autR2e07zVwwUxsH2X9P3LkepYKP2lHbQVB5u80s5awntWF7-qVdUq46Q8N81tyD2vd-NA';
