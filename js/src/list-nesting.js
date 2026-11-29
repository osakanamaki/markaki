// Markakiのリストの階層判定（spec「入れ子の階層」）。
// 行頭の空白の幅を直前の項目と比べて、相対的に階層を決める。

export class ListLevelResolver {
  constructor() {
    /**
     * 各階層で最後に現れた項目。添字0が1段目。
     * @type {{ width: number, level: number }[]}
     */
    this.ancestors = [];
  }

  /** リストが終わったときに呼ぶ。 */
  reset() {
    this.ancestors = [];
  }

  /**
   * 字下げの幅から、新しい項目の階層（1始まり）を決める。
   * @param {number} width measureIndentWidth で数えた幅
   * @returns {number}
   */
  resolve(width) {
    let level;
    if (this.ancestors.length === 0) {
      level = 1;
    } else {
      const previous = this.ancestors[this.ancestors.length - 1];
      if (width >= previous.width + 2) {
        // 直前の項目より2以上深い → 1段深くする
        level = previous.level + 1;
      } else if (width >= previous.width) {
        // 同じ深さ（うっかり入った半角スペース1つも含む） → 同じ階層
        level = previous.level;
      } else {
        // 浅くなる → 祖先の中から階層を探す
        level = this.findLevelAmongAncestors(width);
      }
    }
    this.ancestors = this.ancestors.slice(0, level - 1);
    this.ancestors.push({ width, level });
    return level;
  }

  /**
   * 浅くなったときの階層を決める。
   * - 同じ深さの祖先があれば、その階層
   * - どの祖先よりも浅ければ、1段目
   * - 祖先の間に挟まる深さなら、幅の差が小さい方の階層（同じ差なら深い方）
   * @param {number} width
   */
  findLevelAmongAncestors(width) {
    for (let index = this.ancestors.length - 1; index >= 0; index--) {
      if (this.ancestors[index].width === width) {
        return this.ancestors[index].level;
      }
    }
    if (width < this.ancestors[0].width) {
      return 1;
    }
    let nearest = this.ancestors[0];
    for (const ancestor of this.ancestors) {
      if (Math.abs(ancestor.width - width) <= Math.abs(nearest.width - width)) {
        nearest = ancestor;
      }
    }
    return nearest.level;
  }
}
