// Configurazione del server (Supabase).
// Prendi i valori da: Supabase → Project Settings → API (o "Connect").
// La "anon / publishable key" è pensata per stare nel browser: i dati sono
// protetti dal login e dalle regole definite in supabase/setup.sql.
//
// Se lasci vuoti i due campi, l'app funziona solo in locale (dati nel browser).
window.X2D_CONFIG = {
  supabaseUrl: '',      // es. 'https://abcdefghijkl.supabase.co'
  supabaseAnonKey: '',  // es. 'eyJhbGciOi...' oppure 'sb_publishable_...'
};
