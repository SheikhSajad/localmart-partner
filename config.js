// LocalMart Partner panel — runs inside the "bms" Supabase project (SBNAPPS org),
// in its own "localmart" schema. When LocalMart gets its own project, change
// these four values (schema back to 'public').
// The anon key is public by design; Row Level Security protects the data.
window.LM_CONFIG = {
  supabaseUrl: 'https://jedsfmvforjnlytvgtcu.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImplZHNmbXZmb3Jqbmx5dHZndGN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQxMjcxMjgsImV4cCI6MjA5OTcwMzEyOH0.owGaUY4EXjwhpCkR6chCv5MK7Vge0lu0Rh7JF7MnudI',
  schema: 'localmart',
  bucket: 'localmart-products'
};
