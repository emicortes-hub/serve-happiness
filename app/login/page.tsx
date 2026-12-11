
'use client';

import { useState, type FormEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import styles from './login.module.css';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const supabase = createClient();

      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setError('Credenciales incorrectas o acceso no disponible.');
        return;
      }

      window.location.assign('/dashboard/biz_jbDM2ID0GqGW3z');

    } catch {
      setError('No fue posible establecer conexión con el sistema.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className={styles.page}>

      <div className={styles.container}>

        <span className={styles.badge}>
          SISTEMA DE SOPORTE INTELIGENTE
        </span>

        <img
          src="/logo-serve.png"
          alt="SERVE"
          className={styles.logo}
        />

        <p className={styles.brand}>
          CLIENT OPERATIONS
        </p>

        <section className={styles.card}>

          <h1 className={styles.title}>
            Centro de operaciones
          </h1>

          <p className={styles.subtitle}>
            Acceso exclusivo para personal autorizado.
          </p>

          <form
            onSubmit={handleLogin}
            className={styles.form}
          >

            <div className={styles.field}>
              <label htmlFor="email">
                Correo electrónico
              </label>

              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="correo@empresa.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className={styles.field}>
              <label htmlFor="password">
                Contraseña
              </label>

              <input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {error && (
              <div role="alert" className={styles.error}>
                {error}
              </div>
            )}

            <button
              type="submit"
              className={styles.button}
              disabled={loading}
            >
              {loading
                ? 'Autenticando...'
                : 'Acceder al sistema →'}
            </button>

          </form>

          <div className={styles.security}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z" />
              <path d="m9 12 2 2 4-4" />
            </svg>

            Acceso restringido
          </div>

        </section>

        <p className={styles.acronym}>
          SISTEMA · ESTRATEGIA · RESULTADOS · VALOR · ÉLITE
        </p>

        <footer className={styles.footer}>
          © 2026 SERVE — Support Engine 3.0
        </footer>

      </div>

    </main>
  );
}
