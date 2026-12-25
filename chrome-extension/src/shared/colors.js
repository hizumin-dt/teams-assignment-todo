/**
 * 教科（クラス）ごとの安定したカラー割り当て
 * 同じ教科名なら常に同じ落ち着いたカラーパレットを返す。
 */

export const COURSE_PALETTE = [
  { id: 'teal',    bg: '#e6f4f1', text: '#0f6b5c', dot: '#0d9488', darkBg: '#123632', darkText: '#5eead4' },
  { id: 'blue',    bg: '#e8f1fb', text: '#1d4ed8', dot: '#2563eb', darkBg: '#172a4a', darkText: '#93c5fd' },
  { id: 'amber',   bg: '#fef3e2', text: '#b45309', dot: '#d97706', darkBg: '#3b2810', darkText: '#fcd34d' },
  { id: 'rose',    bg: '#fce8ec', text: '#be123c', dot: '#e11d48', darkBg: '#3f1722', darkText: '#fda4af' },
  { id: 'emerald', bg: '#e7f6ec', text: '#15803d', dot: '#16a34a', darkBg: '#143321', darkText: '#86efac' },
  { id: 'slate',   bg: '#eef1f5', text: '#334155', dot: '#475569', darkBg: '#242c38', darkText: '#cbd5e1' },
  { id: 'orange',  bg: '#fff0e5', text: '#c2410c', dot: '#ea580c', darkBg: '#3d2012', darkText: '#fdba74' },
  { id: 'cyan',    bg: '#e6f6fa', text: '#0e7490', dot: '#0891b2', darkBg: '#12343f', darkText: '#67e8f9' },
  { id: 'lime',    bg: '#f0f7e4', text: '#4d7c0f', dot: '#65a30d', darkBg: '#233312', darkText: '#bef264' },
  { id: 'indigo',  bg: '#eceffe', text: '#3730a3', dot: '#4f46e5', darkBg: '#1e214a', darkText: '#a5b4fc' },
];

/**
 * 文字列から安定したハッシュ値を計算する (FNV-1a 32bit)
 * @param {string} input
 * @returns {number}
 */
export function hashString(input) {
  const str = String(input || '').trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * 教科名からカラーオブジェクトを取得する
 * @param {string} courseName
 * @returns {typeof COURSE_PALETTE[number]}
 */
export function getCourseColor(courseName) {
  if (!courseName) return COURSE_PALETTE[5];
  const idx = hashString(courseName) % COURSE_PALETTE.length;
  return COURSE_PALETTE[idx];
}
