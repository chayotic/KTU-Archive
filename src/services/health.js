export async function fetchHealth() {
  const response = await fetch('/api/health', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Health request failed with ${response.status}`);
  return response.json();
}
