'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');

    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        setError('Credenciales incorrectas o acceso no disponible.');
        return;
      }

      const companyId =
        new URLSearchParams(window.location.search).get('companyId') ||
        'biz_jbDM2ID0GqGW3z';
      router.push(`/dashboard/${encodeURIComponent(companyId)}`);
    } catch {
      setError('No fue posible establecer conexión con el sistema.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: '#081120',
        color: '#f0f6fc',
        fontFamily: 'Arial, sans-serif',
      }}
    >
      <section
        style={{
          width: 'min(100%, 420px)',
          padding: 32,
          border: '1px solid #1a2a47',
          borderRadius: 16,
          background: '#0f192d',
        }}
      >
        <h1 style={{ marginTop: 0 }}>Centro de operaciones</h1>
        <p style={{ color: '#8b9bb4' }}>Acceso exclusivo para personal autorizado.</p>
        <form onSubmit={handleLogin} style={{ display: 'grid', gap: 14 }}>
          <label>
            Correo electrónico
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              style={{ display: 'block', width: '100%', marginTop: 6, padding: 10 }}
            />
          </label>
          <label>
            Contraseña
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              style={{ display: 'block', width: '100%', marginTop: 6, padding: 10 }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={loading}>
            {loading ? 'Autenticando…' : 'Acceder al sistema'}
          </button>
        </form>
      </section>
    </main>
  );
}
