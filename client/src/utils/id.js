export function idOf(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return String(value.id || value._id || '');
  return '';
}

export function isValidId(value) {
  const id = idOf(value);
  return /^[a-fA-F0-9]{24}$/.test(id) || /^[a-zA-Z0-9_-]{6,}$/.test(id);
}
