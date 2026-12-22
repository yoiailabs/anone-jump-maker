/** 画面最下部の「反応」に載せる X の埋め込み。公式 oEmbed の HTML をそのまま使う。 */
export type ReactionPost = {
  readonly id: string;
  readonly handle: string;
  readonly author: string;
  readonly href: string;
  readonly dateLabel: string;
  /** publish.x.com が返す <p> 内 HTML（ハッシュタグ・動画サムネ用 t.co）。 */
  readonly bodyHtml: string;
};

const HASHTAG_ANONE =
  "https://x.com/hashtag/%E3%81%82%E3%81%AE%E3%81%AD%E3%82%B8%E3%83%A3%E3%83%B3%E3%83%97?src=hash&amp;ref_src=twsrc%5Etfw";
const HASHTAG_MAKER =
  "https://x.com/hashtag/%E3%81%82%E3%81%AE%E3%81%AD%E3%82%B8%E3%83%A3%E3%83%B3%E3%83%97%E3%83%A1%E3%83%BC%E3%82%AB%E3%83%BC?src=hash&amp;ref_src=twsrc%5Etfw";
const HASHTAG_YANE =
  "https://x.com/hashtag/%E3%82%84%E3%81%AD%E3%81%8B%E3%82%89%E8%A6%8B%E3%81%A6%E3%82%8B%E3%82%88?src=hash&amp;ref_src=twsrc%5Etfw";

/** 上から順に表示する。先頭が公式ナナツカゼ。 */
export const REACTION_POSTS: readonly ReactionPost[] = [
  {
    id: "2100840133016912147",
    handle: "Nanatsukaze_ofc",
    author: "ナナツカゼ",
    href: "https://x.com/Nanatsukaze_ofc/status/2100840133016912147",
    dateLabel: "2026年9月18日",
    bodyHtml: `<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> が<br>簡単に作れるようになったﾆｬ!<a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <br>ぜひ試してみてね ^. .^ ੭ <a href="https://t.co/ONLDedNFIH">pic.twitter.com/ONLDedNFIH</a>`,
  },
  {
    id: "2100570924915548571",
    handle: "PIKASONIC_ofc",
    author: "PIKASONIC",
    href: "https://x.com/PIKASONIC_ofc/status/2100570924915548571",
    dateLabel: "2026年9月17日",
    bodyHtml: `おおおお簡単に作れた！！すげぇ！！<a href="${HASHTAG_ANONE}">#あのねジャンプ</a>　<a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/bE2NrhhaEI">pic.twitter.com/bE2NrhhaEI</a>`,
  },
  {
    id: "2100880092864122959",
    handle: "_nakotanmaru",
    author: "nakotanmaru",
    href: "https://x.com/_nakotanmaru/status/2100880092864122959",
    dateLabel: "2026年9月18日",
    bodyHtml: `僕の好きな空の写真でやってみた<br>同じ空は二度と見れないんだよ<br> <a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/ocpFNsQRb9">pic.twitter.com/ocpFNsQRb9</a>`,
  },
  {
    id: "2100797924125049167",
    handle: "02_ZERO_Ni",
    author: "ZERO-2",
    href: "https://x.com/02_ZERO_Ni/status/2100797924125049167",
    dateLabel: "2026年9月18日",
    bodyHtml: `普通にこれ神すぎてやばい<br>元々好きだった曲だったからさらにすごく感じる<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/xpr62SnAh4">https://t.co/xpr62SnAh4</a> <a href="https://t.co/0PgRlAQJq1">pic.twitter.com/0PgRlAQJq1</a>`,
  },
  {
    id: "2100906505587626344",
    handle: "_yofukasi_3150",
    author: "よふかしぐみ☘️🍊💫🗝♠︎",
    href: "https://x.com/_yofukasi_3150/status/2100906505587626344",
    dateLabel: "2026年9月18日",
    bodyHtml: `神すぎるだろこのサイトwww<br>たのしぃ！！！<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/UmwnlmmOOU">pic.twitter.com/UmwnlmmOOU</a>`,
  },
  {
    id: "2100928096262344908",
    handle: "habotan_bloom",
    author: "はりきりぼたん☪",
    href: "https://x.com/habotan_bloom/status/2100928096262344908",
    dateLabel: "2026年9月18日",
    bodyHtml: `ファンメイドのこれ楽しい〜〜〜<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/RnOlIWRcEZ">https://t.co/RnOlIWRcEZ</a> <a href="https://t.co/qRvJ6onkgS">pic.twitter.com/qRvJ6onkgS</a>`,
  },
  {
    id: "2100921962474389924",
    handle: "Black_umya",
    author: "さくぱん🏖️🫶",
    href: "https://x.com/Black_umya/status/2100921962474389924",
    dateLabel: "2026年9月18日",
    bodyHtml: `大好きな曲の神メーカーをお借りしました🫶<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a><a href="${HASHTAG_YANE}">#やねから見てるよ</a> <a href="https://t.co/dkH3fvKaBj">pic.twitter.com/dkH3fvKaBj</a>`,
  },
  {
    id: "2100613865503588831",
    handle: "iihhlc",
    author: "ホットむぎ茶",
    href: "https://x.com/iihhlc/status/2100613865503588831",
    dateLabel: "2026年9月17日",
    bodyHtml: `めっちゃ簡単に作れた！<br>今まで撮った景色がこんな所で役に立つとは…<br> <a href="${HASHTAG_ANONE}">#あのねジャンプ</a>  <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/henwREGxWS">https://t.co/henwREGxWS</a> <a href="https://t.co/yg2zdnDTJn">pic.twitter.com/yg2zdnDTJn</a>`,
  },
  {
    id: "2100897848061784121",
    handle: "VfLcPI4qES19291",
    author: "スルメ　ᗦ↞︎◃︎",
    href: "https://x.com/VfLcPI4qES19291/status/2100897848061784121",
    dateLabel: "2026年9月18日",
    bodyHtml: `すごい、あっという間作れる！<br>2026の春と夏の思い出を詰めてみた。<a href="${HASHTAG_ANONE}">#あのねジャンプ</a> <a href="${HASHTAG_MAKER}">#あのねジャンプメーカー</a> <a href="https://t.co/OEIkiFOg1C">pic.twitter.com/OEIkiFOg1C</a>`,
  },
];

const WIDGETS_SRC = "https://platform.twitter.com/widgets.js";
const WIDGETS_SCRIPT_ID = "twitter-wjs";

type TwitterWidgetsApi = {
  widgets: {
    load: (element?: HTMLElement) => Promise<unknown>;
  };
};

type TwitterQueue = {
  widgets?: TwitterWidgetsApi["widgets"];
  _e?: Array<(twttr: TwitterWidgetsApi) => void>;
  ready?: (callback: (twttr: TwitterWidgetsApi) => void) => void;
};

declare global {
  interface Window {
    twttr?: TwitterQueue;
  }
}

function embedBlockquote(post: ReactionPost, theme: "light" | "dark"): string {
  return `
    <blockquote class="twitter-tweet" data-theme="${theme}" data-lang="ja" data-dnt="true" data-align="center">
      <p lang="ja" dir="ltr">${post.bodyHtml}</p>
      &mdash; ${post.author} (@${post.handle})
      <a href="${post.href}?ref_src=twsrc%5Etfw">${post.dateLabel}</a>
    </blockquote>
  `;
}

/** publish.x.com が返す blockquote を投稿順に並べる。widgets.js が iframe に置き換える。 */
export function reactionEmbedHtml(theme: "light" | "dark" = "light"): string {
  return REACTION_POSTS.map((post) => embedBlockquote(post, theme)).join("");
}

/** display:none の親では widgets.js が高さ 0 で固まる。見える箱だけで載せる。 */
export function isEmbedHostVisible(host: HTMLElement): boolean {
  if (typeof host.closest === "function" && host.closest("[hidden]")) return false;
  if (typeof host.getBoundingClientRect !== "function") return true;
  const box = host.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** メーカー下部の反応は画面に入るまで widgets.js を載せない。 */
export const REACTIONS_HYDRATE_ROOT_MARGIN = "0px";

/** hidden を外したあとのレイアウトが乗るまで待ってから埋め込む。 */
export function whenEmbedHostVisible(host: HTMLElement, run: () => void): void {
  const kick = () => {
    if (isEmbedHostVisible(host)) run();
  };
  if (typeof requestAnimationFrame !== "function") {
    kick();
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(kick);
  });
}

/** 交差したら一度だけ run。IO が無い環境ではすぐ実行する。 */
export function whenNearViewport(
  target: Element,
  run: () => void,
  rootMargin = REACTIONS_HYDRATE_ROOT_MARGIN,
): () => void {
  if (typeof IntersectionObserver !== "function") {
    run();
    return () => {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      io.disconnect();
      run();
    },
    { root: null, rootMargin, threshold: 0 },
  );
  io.observe(target);
  return () => io.disconnect();
}

/** innerHTML のあとで呼び、公式ウィジェットに差し替える（複数 blockquote も一度で load）。 */
export function hydrateReactionEmbed(container: HTMLElement): void {
  if (!isEmbedHostVisible(container)) return;
  const run = (twttr: TwitterWidgetsApi) => {
    void twttr.widgets.load(container);
  };

  const queued = window.twttr;
  if (queued?.widgets?.load) {
    run({ widgets: queued.widgets });
    return;
  }
  if (queued?.ready) {
    queued.ready(run);
    ensureWidgetsScript();
    return;
  }

  window.twttr = {
    _e: [run],
    ready(callback) {
      const api = window.twttr;
      if (api?.widgets?.load) {
        callback({ widgets: api.widgets });
        return;
      }
      (api?._e ?? (this._e = [])).push(callback);
    },
  };
  ensureWidgetsScript();
}

/**
 * iframe 済みの埋め込みは load だけでは伸びない。
 * 見えているときだけ blockquote に戻して widgets.js を載せ直す。
 */
export function remountReactionEmbed(container: HTMLElement, html: string): void {
  if (!isEmbedHostVisible(container)) return;
  container.innerHTML = html;
  hydrateReactionEmbed(container);
}

function ensureWidgetsScript(): void {
  if (document.getElementById(WIDGETS_SCRIPT_ID)) return;
  const script = document.createElement("script");
  script.id = WIDGETS_SCRIPT_ID;
  script.src = WIDGETS_SRC;
  script.async = true;
  script.charset = "utf-8";
  document.body.append(script);
}
