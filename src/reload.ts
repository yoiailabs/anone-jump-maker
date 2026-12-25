// WebKit は一度失敗した modulepreload をページ更新後も再利用することがある。
// 通常時は再取得せず、ユーザーが再読み込みを選んだときだけ失敗した JS を取り直す。
const failedModules = new Set<string>();

export function watchModuleErrors() {
  const onError = ({ target }: Event) => {
    if (!(target instanceof HTMLLinkElement) || target.rel !== "modulepreload") return;
    if (target.href.startsWith(`${location.origin}/_astro/`) && target.href.endsWith(".js")) {
      failedModules.add(target.href);
    }
  };
  document.addEventListener("error", onError, true);
  return () => document.removeEventListener("error", onError, true);
}

export async function reloadPage() {
  try {
    await Promise.allSettled([...failedModules].map(async (url) => {
      const response = await fetch(url, {
        mode: "same-origin", cache: "reload", signal: AbortSignal.timeout(2000),
      });
      if (response.ok) await response.arrayBuffer();
    }));
  } finally {
    // 更新で古い JS が消えていても、新しい HTML から起動し直す。
    location.reload();
  }
}
