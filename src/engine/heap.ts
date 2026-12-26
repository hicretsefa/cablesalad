export type Timer = { at: number; seq: number; fn: (() => void) | null };

/** smallest time first. same time = whoever was added first, so a run always plays out the same way */
export class Heap {
  private a: Timer[] = [];

  get size() {
    return this.a.length;
  }

  peek(): Timer | undefined {
    return this.a[0];
  }

  push(t: Timer) {
    const a = this.a;
    let i = a.push(t) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!before(t, a[up])) break;
      a[i] = a[up];
      i = up;
    }
    a[i] = t;
  }

  pop(): Timer | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (!a.length || !last) return top;
    let i = 0;
    for (;;) {
      let kid = 2 * i + 1;
      if (kid >= a.length) break;
      if (kid + 1 < a.length && before(a[kid + 1], a[kid])) kid++;
      if (!before(a[kid], last)) break;
      a[i] = a[kid];
      i = kid;
    }
    a[i] = last;
    return top;
  }
}

const before = (a: Timer, b: Timer) => a.at < b.at || (a.at === b.at && a.seq < b.seq);
