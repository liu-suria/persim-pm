/**
 * v2.7.10 workbench password policy (NIST SP 800-63B style): length over composition rules.
 * ≥ 8 chars, ≤ 128, must not contain the username, must not be a well-known common password.
 */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd',
  '12345678', '123456789', '1234567890', '11111111', '00000000', '88888888', '66666666',
  'qwerty123', 'qwertyui', '1qaz2wsx', 'abc12345', 'abcd1234', 'a12345678', 'aa123456',
  'iloveyou', 'woaini1314', 'admin123', 'admin1234', 'admin12345', 'administrator',
  'welcome1', 'letmein1', 'changeme', 'p@ssw0rd', 'test1234', 'suria123'
]);

export function validateWorkbenchPassword(password: string, username?: string): string | null {
  const pwd = String(password ?? '');
  if (pwd.length < 8) return '密码至少 8 位';
  if (pwd.length > 128) return '密码不能超过 128 位';
  if (COMMON_PASSWORDS.has(pwd.toLowerCase())) return '该密码过于常见，请换一个更难猜的密码';
  const user = String(username ?? '').trim().toLowerCase();
  if (user.length >= 3 && pwd.toLowerCase().includes(user)) return '密码不能包含用户名';
  return null;
}

export function validateMemberPassword(password: string): string | null {
  if (typeof password !== 'string' || !password.trim()) return '密码不能为空';
  const pwd = String(password);
  if (pwd.length < 4) return '密码至少 4 位';
  if (pwd.length > 128) return '密码不能超过 128 位';
  return null;
}
