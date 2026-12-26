// localStorage with a seatbelt. it throws in private windows and when its full, and nobody should notice

const key = (k: string) => `cablesalad:${k}`;

export const drawer = {
  get<T>(k: string): T | null {
    try {
      const raw = localStorage.getItem(key(k));
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  },
  put(k: string, v: unknown) {
    try {
      localStorage.setItem(key(k), JSON.stringify(v));
    } catch {
      // then it wont be there tomorrow, thats fine
    }
  },
};
