import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MailSearchPage from '../src/pages/MailSearchPage';
import { AuthProvider } from '../src/hooks/useAuth';
import { supabase } from '../src/integrations/supabase/client';
import '../src/index.css';
// Signed in as a fixture user whose role comes from ?role= (default senior
// counsel); the searches themselves are answered by the test (browser-smoke.mjs).
const role = new URLSearchParams(location.search).get('role') ?? 'senior_counsel';
const session = { access_token: 'fixture', user: { id: 'u1', email: 'me@akla.com.pk' } };
Object.assign(supabase.auth, {
  getSession: async () => ({ data: { session }, error: null }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
});
const rows: Record<string, unknown> = { profiles: { full_name: 'Fixture Counsel', email: 'me@akla.com.pk' }, user_roles: { role } };
const chain = (table: string) => {
  const c = { select: () => c, eq: () => c, single: async () => ({ data: rows[table], error: null }), maybeSingle: async () => ({ data: rows[table], error: null }) };
  return c;
};
Object.assign(supabase, { from: chain });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}><AuthProvider><BrowserRouter><MailSearchPage /></BrowserRouter></AuthProvider></QueryClientProvider>,
);
