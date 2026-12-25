import { COLOR_FILTERS, colorFilterLabel } from "../color-filter.ts";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { ArrowUpRight, Disc3 } from "lucide-react";
import { reloadPage, watchModuleErrors } from "../reload.ts";
import { initSentry, reportError } from "../sentry.ts";
import { HeaderGitHub } from "@/components/HeaderGitHub.tsx";
import { LanguageNav } from "@/components/LanguageNav.tsx";
import { JumpLoop } from "@/components/JumpLoop.tsx";
import { JaPhrase } from "@/components/JaPhrase.tsx";
import { OfficialMvEmbed } from "@/components/OfficialMvEmbed.tsx";
import { SiteFooter } from "@/components/SiteFooter.tsx";
import { pathForApp, t, type AppView, type Locale, type MessageKey } from "../i18n.ts";
import { studioStatusKey, type StudioTab } from "../studio-sheet.ts";
import { StudioSheet, useSideLayout } from "@/components/StudioSheet.tsx";
import { StudioBack } from "@/components/StudioBack.tsx";
import { ASPECT_MODES, DEFAULT_ASPECT, DEFAULT_SWAP_STYLE } from "../layout.ts";
import { ALBUM_NEWS_HREF, JUMP_LOOP_WATCH_HREF, linkBannersHtml } from "../links.ts";
import { reactionEmbedHtml } from "../reactions.ts";
import { MORE_JUMPS_HREF, SHARE_TEXT } from "../share.ts";
import { muteButtonHtml, playPauseButtonHtml, PREVIEW_MUTED_DEFAULT } from "../preview.ts";
import { getPreviewChrome, subscribePreviewChrome } from "../preview-chrome-store.ts";
import { getOptions, getInitialOptions, subscribeOptions } from "../options-store.ts";
import { getPhotoThumbsState, subscribePhotoThumbs } from "../photo-thumbs-store.ts";
import { getFeedback, subscribeFeedback, type FeedbackPlace } from "../feedback-store.ts";
import { makerLogoStackedSize, makerLogoStackedSrc } from "../brand.ts";
import { scheduleHeroLogoHop } from "../hero-logo-hop.ts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { ExportActions } from "../app.ts";

function PreviewChrome({ locale }: { locale: Locale }) {
  const { playing, enabled } = useSyncExternalStore(subscribePreviewChrome, getPreviewChrome, getPreviewChrome);
  return (
    <Button
      variant="site"
      type="button"
      id="previewToggle"
      className="preview-toggle btn ghost"
      disabled={!enabled}
      aria-pressed={playing ? "true" : "false"}
      aria-label={t(locale, playing ? "previewPause" : "previewPlay")}
      dangerouslySetInnerHTML={{ __html: playPauseButtonHtml(playing, locale) }}
    />
  );
}

function PreviewStatus({ locale }: { locale: Locale }) {
  const { playing } = useSyncExternalStore(subscribePreviewChrome, getPreviewChrome, getPreviewChrome);
  return (
    <span
      className="preview-status"
      id="previewStatus"
      data-state={playing ? "playing" : "stopped"}
      role="img"
      aria-label={t(locale, playing ? "previewPlaying" : "previewStopped")}
    >
      <svg className="preview-status-icon preview-status-icon-play" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M8 6.2 18.2 12 8 17.8Z" fill="currentColor" />
      </svg>
      <svg className="preview-status-icon preview-status-icon-pause" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M8 6.2h2.7v11.6H8Zm5.3 0H16v11.6h-2.7Z" fill="currentColor" />
      </svg>
    </span>
  );
}

type MakerAppProps = {
  initialView: AppView;
  locale: Locale;
};

type OptionRowSpec = readonly [
  id: "swap" | "filter" | "blur" | "light" | "character",
  labelKey: MessageKey,
  name: "swap" | "color_filter" | "filter" | "light" | "character",
];

// 編集シートのタブごとの並び。radio の name/value は boot が読むので変えない。
// 向き（aspect）はシートの外、プレビューの真下の AspectSwitch に置く。
const PANEL_ROWS = {
  motion: [
    ["swap", "studioOptionEffect", "swap"],
    ["character", "studioOptionCharacter", "character"],
  ],
  look: [
    ["filter", "studioOptionFilter", "color_filter"],
    ["light", "studioOptionLight", "light"],
    ["blur", "studioOptionBlur", "filter"],
  ],
} as const satisfies Record<Exclude<StudioTab, "photos">, readonly OptionRowSpec[]>;

const hasPhotos = () => getPhotoThumbsState().photos.length > 0;
const noPhotos = () => false;

function StudioStatusPill({ locale }: { locale: Locale }) {
  const { photos } = useSyncExternalStore(subscribePhotoThumbs, getPhotoThumbsState, getPhotoThumbsState);
  const { playing } = useSyncExternalStore(subscribePreviewChrome, getPreviewChrome, getPreviewChrome);
  // 再生状態は #previewStatus が読み上げる。ここは見た目の要約だけ。
  return (
    <p className="studio-status-pill" aria-hidden="true">
      {t(locale, studioStatusKey(photos.length), {
        n: photos.length,
        state: t(locale, playing ? "previewPlaying" : "previewStopped"),
      })}
    </p>
  );
}

/** 横＝横長、縦＝縦長の枠。文字が読めなくても向きが分かるように添える。 */
function AspectMark({ value }: { value: string }) {
  const landscape = value === "landscape";
  return (
    <svg className="aspect-switch-mark" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <rect
        x={landscape ? 2 : 5.5}
        y={landscape ? 5.5 : 2}
        width={landscape ? 16 : 9}
        height={landscape ? 9 : 16}
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

/**
 * プレビュー直下の向き切り替え。シートのタブやたたみ具合に関係なく、いつでも触れる。
 * radio は boot が起動時に掴むので、pick 中も CSS で隠すだけでマウントしたままにする。
 */
function AspectSwitch({ label, options }: {
  label: string;
  options: readonly { value: string; label: string; defaultChecked?: boolean }[];
}) {
  // WebKit は矢印キーで移ったラジオを :focus-visible にしない。キーで動かしている間は :focus でもリングを出す。
  const [keyboard, setKeyboard] = useState(false);
  return (
    <div
      className="aspect-switch"
      role="radiogroup"
      aria-label={label}
      data-keyboard={keyboard ? "true" : undefined}
      onKeyDown={() => setKeyboard(true)}
      onPointerDown={() => setKeyboard(false)}
    >
      {options.map((option) => (
        <label key={option.value}>
          <input type="radio" name="aspect" value={option.value} defaultChecked={option.defaultChecked} />
          <AspectMark value={option.value} />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

function PhotoMark() {
  return (
    <svg className="studio-empty-mark" viewBox="0 0 100 84" aria-hidden="true" focusable="false"
      fill="var(--studio-surface)" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <rect x="13" y="11" width="58" height="50" rx="7" transform="rotate(-12 42 36)" />
      <g transform="rotate(6 56 46)">
        <rect x="24" y="18" width="64" height="56" rx="8" />
        <path d="M25 60 43 40 59 56 68 47 87 65" fill="none" />
        <circle cx="58" cy="34" r="5" fill="currentColor" stroke="none" />
      </g>
      <circle cx="81" cy="19" r="16" fill="currentColor" stroke="var(--studio-surface)" />
      <path d="M81 12v14M74 19h14" stroke="var(--studio-surface)" />
    </svg>
  );
}

export default function MakerApp({ initialView, locale }: MakerAppProps) {
  const started = useRef(false);
  const [bootFailed, setBootFailed] = useState(false);
  const exportActions = useRef<ExportActions | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [PhotoThumbs, setPhotoThumbs] = useState<ComponentType<{ locale: Locale }> | null>(null);
  const addPhotos = useRef<((files: File[]) => void) | null>(null);
  const landingLogoRef = useRef<HTMLImageElement>(null);
  const options = useSyncExternalStore(subscribeOptions, getOptions, getInitialOptions);
  const side = useSideLayout(options.aspect === "portrait");
  const initial = getInitialOptions();
  const optionChoices = {
    aspect: ASPECT_MODES.map((value) => ({
      value,
      label: t(locale, value === "portrait" ? "makerPortrait" : "makerLandscape"),
      defaultChecked: value === DEFAULT_ASPECT,
    })),
    swap: [
      { value: "jump", label: t(locale, "makerJump"), defaultChecked: DEFAULT_SWAP_STYLE === "jump" },
      { value: "zoom", label: t(locale, "makerZoom"), defaultChecked: DEFAULT_SWAP_STYLE === "zoom" },
    ],
    filter: COLOR_FILTERS.map((value) => ({
      value, label: colorFilterLabel(value, locale), defaultChecked: value === initial.color_filter,
    })),
    light: [
      { value: "on", label: t(locale, "makerLightOn"), defaultChecked: initial.light === "on" },
      { value: "off", label: t(locale, "makerLightOff"), defaultChecked: initial.light === "off" },
    ],
    blur: [
      { value: "none", label: t(locale, "makerFilterNone"), defaultChecked: initial.filter === "none" },
      { value: "blur-weak", label: t(locale, "makerBlurWeak"), defaultChecked: initial.filter === "blur-weak" },
      { value: "blur-strong", label: t(locale, "makerBlurStrong"), defaultChecked: initial.filter === "blur-strong" },
    ],
    character: [
      { value: "standard", label: t(locale, "makerCharacterStandard"), defaultChecked: initial.character === "standard" },
      { value: "1.2", label: t(locale, "makerCharacter12"), defaultChecked: initial.character === "1.2" },
      { value: "1.4", label: t(locale, "makerCharacter14"), defaultChecked: initial.character === "1.4" },
    ],
  };
  const optionRows = (rows: readonly OptionRowSpec[]) =>
    rows.map(([id, labelKey, name]) => (
      <OptionRow
        key={id}
        name={name}
        label={t(locale, labelKey)}
        selected={options[name]}
        options={optionChoices[id]}
      />
    ));
  const editing = useSyncExternalStore(subscribePhotoThumbs, hasPhotos, noPhotos);
  const linksHtml = linkBannersHtml(undefined, locale);
  const reactionsHtml = reactionEmbedHtml();

  useEffect(watchModuleErrors, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const root = document.querySelector<HTMLElement>("#app");
    if (!root) return;
    const startSentry = () => {
      initSentry();
    };
    const onFirstGesture = () => startSentry();
    window.addEventListener("pointerdown", onFirstGesture, { once: true, passive: true });
    window.addEventListener("keydown", onFirstGesture, { once: true });
    window.addEventListener("error", onFirstGesture, { once: true });
    window.addEventListener("unhandledrejection", onFirstGesture, { once: true });
    const sentryTimer = window.setTimeout(startSentry, 20000);
    void import("../app.ts")
      .then(({ boot }) => boot(root, {
        locale,
        preparePhotoThumbs: async () => {
          const { PhotoThumbs } = await import("@/components/PhotoThumbs.tsx");
          setPhotoThumbs(() => PhotoThumbs);
        },
        onPhotoDropReady: (add) => {
          addPhotos.current = add;
        },
        onExportActionsReady: (actions) => {
          exportActions.current = actions;
        },
      }))
      .catch((error: unknown) => {
        reportError(error);
        setBootFailed(true);
      });
    return () => {
      window.clearTimeout(sentryTimer);
    };
  }, [locale]);

  useEffect(() => {
    if (initialView !== "maker") return;
    const logo = landingLogoRef.current;
    if (!logo) return;
    return scheduleHeroLogoHop(logo);
  }, [initialView]);

  // 編集画面は 1 画面に収める。写真を選んだ時点のスクロール位置から上端へ戻す。
  useEffect(() => {
    if (editing) window.scrollTo(0, 0);
  }, [editing]);

  const makerHidden = initialView !== "maker";
  const studioHidden = initialView !== "studio";
  const logoSize = makerLogoStackedSize(locale);

  return (
    <>
      {bootFailed && (
        <div className="app" role="alert">
          <p>{t(locale, "makerBootFailed")}</p>
          <Button variant="site" type="button" className="btn" onClick={reloadPage}>
            {t(locale, "makerReload")}
          </Button>
        </div>
      )}
      <div className="app" hidden={bootFailed}>
        <div className="app-view" id="makerView" hidden={makerHidden}>
          <header className="hero">
            <HeaderGitHub id="makerHeaderGitHub" locale={locale} />
            <h1 id="makerTitle">
              <img
                ref={landingLogoRef}
                className="hero-logo"
                src={makerLogoStackedSrc(locale)}
                width={logoSize.width}
                height={logoSize.height}
                alt={t(locale, "makerTitle")}
                decoding="async"
              />
            </h1>
            <p className="maker-intro">{t(locale, "makerIntro")}</p>
            <div className="loop-wrap">
              <JumpLoop
                href={JUMP_LOOP_WATCH_HREF}
                ariaLabel={t(locale, "makerPvAria", { song: t(locale, "songTitle") })}
              />
            </div>
            <div className="make-cta">
              <Button
                variant="site"
                nativeButton={false}
                render={<a id="toStudio" className="btn" href={pathForApp(locale, "studio")} />}
              >
                {t(locale, "makerMakeVideo")}
              </Button>
            </div>
            <section className="maker-story">
              <p className="hero-more">
                <Button
                  variant="site"
                  nativeButton={false}
                  render={
                    <a
                      id="toCommunity"
                      className="btn ghost"
                      href={MORE_JUMPS_HREF}
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                >
                  {t(locale, "communityToCommunity")}
                </Button>
              </p>
              <p className="hero-hashtags" id="landingHashtags">
                {SHARE_TEXT}
              </p>
              <a className="album-news" href={ALBUM_NEWS_HREF} target="_blank" rel="noopener noreferrer" hrefLang="ja">
                <Disc3 className="album-disc" aria-hidden="true" />
                <span>
                  <strong>{t(locale, "albumTitle")}</strong>
                  <time dateTime="2027-03-10">{t(locale, "albumRelease")}</time>
                  <span className="album-details">
                    {t(locale, "albumDetails")} <ArrowUpRight size="1em" aria-hidden="true" />
                  </span>
                </span>
              </a>
            </section>
          </header>

          <footer className="notes">
            <nav className="links" aria-labelledby="linksTitle">
              <p className="links-title" id="linksTitle">
                {t(locale, "makerOfficial")}
              </p>
              <ul className="link-banners" dangerouslySetInnerHTML={{ __html: linksHtml }} />
              <OfficialMvEmbed locale={locale} />
            </nav>
            <section className="reactions" aria-labelledby="reactionsTitle">
              <h2 className="reactions-title" id="reactionsTitle">
                {t(locale, "makerReactions")}
              </h2>
              <div
                className="reactions-embed"
                id="reactionsEmbed"
                dangerouslySetInnerHTML={{ __html: reactionsHtml }}
              />
            </section>
            <LanguageNav locale={locale} view="maker" />
          </footer>
        </div>
        <div
          className="app-view"
          id="studioView"
          hidden={studioHidden}
          data-phase={editing ? "edit" : "pick"}
          data-layout={side ? "side" : "overlay"}
        >
          <header className="studio-top">
            <a id="studioHome" href={pathForApp(locale, "maker")}>
              <img
                className="hero-logo"
                src={makerLogoStackedSrc(locale)}
                width={logoSize.width}
                height={logoSize.height}
                alt={t(locale, "makerTitle")}
                decoding="async"
              />
            </a>
            <h1 id="studioTitle" className="studio-title">
              {t(locale, "studioTitle")}
            </h1>
            <JaPhrase
              id="onDeviceNote"
              className="make-note"
              locale={locale}
              text={t(locale, "makerOnDevice")}
            />
          </header>
          <section className="studio-stage studio-player" aria-label={t(locale, "previewTitle")}>
            <div className="studio-player-bar">
              <StudioBack locale={locale} editing={editing} />
              <Button
                variant="site"
                type="button"
                id="saveBtn"
                className="btn preview-save-btn"
                disabled
                aria-describedby="previewSaveHint"
              >
                {t(locale, "makerSave")}
              </Button>
              <JaPhrase
                id="previewSaveHint"
                className="preview-save-hint"
                locale={locale}
                text={t(locale, "previewSaveHint")}
              />
            </div>
            <div className="stage-wrap">
              <div className="stage" id="stage" data-aspect={DEFAULT_ASPECT} aria-pressed="false">
                {/* 写真を選ぶボタンと同じ働き。タップの的として残し、Tab では写真を選ぶボタンに任せる。 */}
                <button
                  type="button"
                  className="studio-empty"
                  id="studioEmpty"
                  tabIndex={-1}
                  aria-label={t(locale, "studioEmpty")}
                  data-over={dragOver || undefined}
                  onDragOver={(event) => {
                    event.preventDefault();
                    const accept = !event.currentTarget.disabled && event.dataTransfer.types.includes("Files");
                    event.dataTransfer.dropEffect = accept ? "copy" : "none";
                    setDragOver(accept);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    if (!event.currentTarget.disabled) addPhotos.current?.([...event.dataTransfer.files]);
                  }}
                >
                  <PhotoMark />
                  <span className="drop-hint">{t(locale, "studioDrop")}</span>
                </button>
                <PreviewChrome locale={locale} />
                <div className="preview-transport" id="previewTransport">
                  <PreviewStatus locale={locale} />
                  <input
                    id="previewSeek"
                    className="preview-seek"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    defaultValue={0}
                    disabled
                    aria-label={t(locale, "previewSeekAria")}
                  />
                  <span className="preview-time" id="previewTime" aria-hidden="true">
                    0:00
                  </span>
                  <div className="preview-actions">
                      <Button
                        variant="site"
                        type="button"
                        id="muteBtn"
                        className="btn ghost notranslate"
                        translate="no"
                        aria-pressed={PREVIEW_MUTED_DEFAULT ? "false" : "true"}
                        dangerouslySetInnerHTML={{ __html: muteButtonHtml(PREVIEW_MUTED_DEFAULT, locale) }}
                      />
                    </div>
                </div>
              </div>
            </div>
            <div className="studio-player-foot">
              <AspectSwitch label={t(locale, "studioOptionAspect")} options={optionChoices.aspect} />
              <StudioStatusPill locale={locale} />
            </div>
            <LiveFeedback id="previewFeedback" place="preview" />
            <LiveFeedback id="saveFeedback" place="save" />
          </section>
          <StudioSheet
            locale={locale}
            editing={editing}
            side={side}
            panels={{
              photos: (
                <div className="studio-photos">
                  <div className="make-cta">
                    <div className="pick-row">
                      <Label className="file-btn">
                        <input
                          id="picker"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif,image/*"
                          multiple
                          aria-describedby="pickHint"
                        />
                        <span id="pickerLabel">{t(locale, "makerPickPhotos")}</span>
                      </Label>
                      <p id="pickHint" className="make-note">
                        {t(locale, "makerPhotoCountHint")}
                      </p>
                    </div>
                    <LiveFeedback id="photoFeedback" place="photo" />
                  </div>
                  {editing && PhotoThumbs && <PhotoThumbs locale={locale} />}
                </div>
              ),
              motion: optionRows(PANEL_ROWS.motion),
              look: optionRows(PANEL_ROWS.look),
            }}
          />
          <section className="studio-tools">
            <dialog
              className="export-panel export-sheet"
              id="exportPanel"
              data-export-phase="busy"
              aria-labelledby="exportTitle"
              aria-describedby="exportKeepOpen"
              tabIndex={-1}
              onClose={() => exportActions.current?.syncClose()}
              onCancel={(event) => {
                event.preventDefault();
                if (event.currentTarget.dataset.exportPhase === "done") exportActions.current?.close();
              }}
              onKeyDown={(event) => {
                if (event.key !== "Tab") return;
                const dialog = event.currentTarget;
                const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button:not([hidden]):enabled")];
                const first = buttons[0];
                const last = buttons.at(-1);
                const active = document.activeElement;
                // ネイティブ dialog からブラウザの UI へ Tab が抜けるのを防ぐ。
                if (!first || !last) {
                  event.preventDefault();
                  dialog.focus();
                } else if (event.shiftKey && (active === first || active === dialog)) {
                  event.preventDefault();
                  last.focus();
                } else if (!event.shiftKey && (active === last || active === dialog)) {
                  event.preventDefault();
                  first.focus();
                }
              }}
            >
              <header className="preview-head">
                <h2 id="exportTitle">{t(locale, "exportTitle")}</h2>
              </header>
              <p className="export-status notranslate" id="exportStatus" translate="no" aria-live="polite" hidden />
              <div className="export-progress">
                <progress
                  id="exportProgress"
                  className="export-progress-bar"
                  max={100}
                  value={0}
                  aria-label={t(locale, "exportProgressAria")}
                />
                <span className="export-progress-label notranslate" id="exportProgressLabel" translate="no">
                  {t(locale, "exportPercent", { percent: 0 })}
                </span>
              </div>
              <JaPhrase
                id="exportKeepOpen"
                className="export-keep-open"
                locale={locale}
                text={t(locale, "exportKeepOpen")}
              />
              <Button
                variant="site"
                type="button"
                id="cancelExportBtn"
                className="btn ghost"
                onClick={() => exportActions.current?.cancel()}
              >
                {t(locale, "exportCancel")}
              </Button>
              <Button
                variant="site"
                type="button"
                id="downloadExportBtn"
                className="btn"
                hidden
                onClick={() => exportActions.current?.save()}
              >
                {t(locale, "exportDownload")}
              </Button>
              <Button
                variant="site"
                type="button"
                id="closeExportBtn"
                className="btn ghost"
                hidden
                onClick={() => exportActions.current?.close()}
              >
                {t(locale, "exportClose")}
              </Button>
            </dialog>
          </section>
          <LanguageNav locale={locale} view="studio" />
        </div>
        <SiteFooter locale={locale} />
      </div>
    </>
  );
}

function LiveFeedback({ id, place }: { id: string; place: FeedbackPlace }) {
  const snap = useSyncExternalStore(
    subscribeFeedback,
    () => getFeedback(place),
    () => getFeedback(place),
  );
  return (
    <p
      className="status feedback notranslate"
      id={id}
      data-kind={snap.kind}
      translate="no"
      aria-live="polite"
      hidden={snap.text.length === 0}
    >
      {snap.text}
      {snap.action && (
        <Button
          variant="site"
          type="button"
          className={place === "photo" ? "btn" : "feedback-action"}
          onClick={snap.action.run}
        >
          {snap.action.label}
        </Button>
      )}
    </p>
  );
}

// Radios stay uncontrolled: boot reads/restores them and owns export disabled state.
// The store also reports programmatic changes, which must reveal the checked choice.
function OptionRow({ name, label, selected, options }: {
  name: string;
  label: string;
  selected: string;
  options: readonly { value: string; label: string; defaultChecked?: boolean }[];
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const updateEdges = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const start = scroller.scrollLeft > 1;
    const end = scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 1;
    setEdges((previous) => previous.start === start && previous.end === end ? previous : { start, end });
  };

  const reveal = (input: HTMLInputElement) => {
    const scroller = scrollerRef.current;
    const choice = input.closest("label");
    if (!scroller || !choice) return;
    const viewport = scroller.getBoundingClientRect();
    const box = choice.getBoundingClientRect();
    // Leave room for the edge hint; clamping at either end removes that fade.
    const fadeWidth = parseFloat(getComputedStyle(scroller.parentElement!, "::before").width);
    const inset = Math.min(fadeWidth + 4, Math.max(4, (scroller.clientWidth - box.width) / 2));
    if (box.left < viewport.left + inset) scroller.scrollLeft += box.left - viewport.left - inset;
    else if (box.right > viewport.right - inset) scroller.scrollLeft += box.right - viewport.right + inset;
    updateEdges();
  };

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const refresh = () => {
      const checked = scroller.querySelector<HTMLInputElement>("input:checked");
      if (checked) reveal(checked);
      updateEdges();
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => observer.disconnect();
  }, [selected]);

  return (
    <div className="studio-option-row" role="radiogroup" aria-labelledby={`${name}Label`}>
      <span className="studio-option-label" id={`${name}Label`}>{label}</span>
      <div className="option-scroll-frame" data-fade-start={edges.start} data-fade-end={edges.end}>
        <div
          className="option-scroll"
          ref={scrollerRef}
          onScroll={updateEdges}
          onFocus={(event) => reveal(event.target as HTMLInputElement)}
          onChange={(event) => reveal(event.target as HTMLInputElement)}
        >
          <div className={`option-segments${name === "color_filter" ? " option-segments-pills" : ""}`}>
            {options.map((option) => (
              <label key={`${name}-${option.value}`}>
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  aria-label={option.label}
                  defaultChecked={option.defaultChecked}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
