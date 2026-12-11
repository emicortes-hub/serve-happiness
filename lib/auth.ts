import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase';

export class AuthError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export async function requireStaff() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AuthError('Sesión no válida', 401);
  }

  const { data: staff, error } = await supabaseAdmin
    .from('serve_staff')
    .select('user_id, full_name, global_role, is_active')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    throw new AuthError('Error de autorización', 500);
  }

  if (
    !staff ||
    !staff.is_active ||
    !['super_admin', 'staff'].includes(staff.global_role)
  ) {
    throw new AuthError('Acceso denegado', 403);
  }

  return {
    user,
    staff,
    isSuperAdmin: staff.global_role === 'super_admin',
  };
}

export async function requireCompanyAccess(
  companyId: string,
  allowedRoles: ('admin' | 'mentor')[] = ['admin', 'mentor']
) {
  const session = await requireStaff();

  if (!companyId?.trim()) {
    throw new AuthError('Empresa requerida', 400);
  }

  const { data: tenant, error: tenantError } =
    await supabaseAdmin
      .from('tenants')
      .select('company_id, client_name')
      .eq('company_id', companyId)
      .maybeSingle();

  if (tenantError) {
    throw new AuthError('Error validando empresa', 500);
  }

  if (!tenant) {
    throw new AuthError('Empresa no encontrada', 404);
  }

  if (session.isSuperAdmin) {
    return {
      ...session,
      tenant,
      role: 'super_admin' as const,
    };
  }

  const { data: access, error } = await supabaseAdmin
    .from('serve_staff_access')
    .select('role, is_active')
    .eq('user_id', session.user.id)
    .eq('company_id', companyId)
    .maybeSingle();

  if (error) {
    throw new AuthError('Error validando permisos', 500);
  }

  if (
    !access ||
    !access.is_active ||
    !allowedRoles.some((role) => role === access.role)
  ) {
    throw new AuthError('Acceso denegado', 403);
  }

  return {
    ...session,
    tenant,
    role: access.role,
  };
}