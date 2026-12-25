export const fmt = (n: number): string =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('pt-BR');

export const fmtSigned = (n: number): string =>
  (n > 0 ? '+' : n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('pt-BR');

export const ROULETTE_COLORS: Record<number, string> = {
  1: '#e53935', 2: '#fb8c00', 3: '#fdd835', 4: '#8e24aa', 5: '#ba68c8',
  6: '#29b6f6', 7: '#1e88e5', 8: '#9ccc65', 9: '#43a047', 10: '#2e7d32',
};

export const SPACE_COLORS: Record<string, string> = {
  verde: '#2e9e4f', amarelo: '#f2b705', cinza: '#8d99ae', azul: '#2f80ed',
  roxo: '#9b5de5', laranja: '#f4842b', bege: '#e8dcc3',
};

export const PLAYER_COLORS = [
  { id: 'vermelho', nome: 'Vermelho', hex: '#e53935' },
  { id: 'azul', nome: 'Azul', hex: '#1e88e5' },
  { id: 'verde', nome: 'Verde', hex: '#2e9e4f' },
  { id: 'amarelo', nome: 'Amarelo', hex: '#f2b705' },
  { id: 'roxo', nome: 'Roxo', hex: '#8e24aa' },
  { id: 'laranja', nome: 'Laranja', hex: '#fb8c00' },
  { id: 'rosa', nome: 'Rosa', hex: '#ec407a' },
  { id: 'preto', nome: 'Preto', hex: '#37474f' },
] as const;

export type PlayerColorId = (typeof PLAYER_COLORS)[number]['id'];

export function colorOf(id: string) {
  return PLAYER_COLORS.find((c) => c.id === id) ?? PLAYER_COLORS[0];
}
