import { syncOptions } from "./options-store.ts";
import { DEFAULT_COLOR_FILTER, normalizeColorFilter, type ColorFilter } from "./color-filter.ts";
import {
  GENERATE_CANCEL_EVENT,
  GENERATE_FAIL_EVENT,
  GENERATE_START_EVENT,
  MAKE_OPEN_EVENT,
  generateFailReason,
  PHOTO_PICKER_OPEN_EVENT,
  PHOTOS_REJECTED_EVENT,
  PHOTOS_SELECTED_EVENT,
  trackEvent,
  VIDEO_PREVIEW_EVENT,
  VIDEO_SAVE_EVENT,
  videoEventParams,
} from "./analytics.ts";
import { previewResolutionScale } from "./canvas-size.ts";
import type { CharacterFrame, Compositor } from "./compositor.ts";
import { readPreviewBenchFlags, summarizePaintSamples } from "./preview-bench.ts";
import {
  EXPORT_FPS,
  exportJumpVideo,
  exportProgressPercent,
  isAbortError,
  markCharacterVideoUsed,
  rewindCharacterVideo,
  seekVideo,
  throwIfAborted,
} from "./export.ts";
import {
  DEFAULT_ASPECT,
  DEFAULT_IMAGE_FILTER,
  DEFAULT_LIGHTING,
  DEFAULT_SWAP_STYLE,
  JUMP_RISE_FRAMES,
  RECOMMENDED_CHARACTER_SIZE,
  isAspectMode,
  isCharacterSize,
  isImageFilter,
  isSwapStyle,
  TEMPLATES,
  type AspectMode,
  type CharacterSize,
  type ImageFilter,
  type SwapStyle,
} from "./layout.ts";
import { persistLocale, syncLanguageNav } from "./i18n-client.ts";
import {
  DEFAULT_LOCALE,
  localeFromLanguageTags,
  localeRedirectLocation,
  messageFromError,
  parseAppPath,
  pathForApp,
  t,
  type Locale,
} from "./i18n.ts";
import {
  appPathFromClick,
  canonicalAppUrl,
  documentTitleForView,
  parseAppLocation,
  parseAppView,
  type AppView,
} from "./nav.ts";
import { reactionEmbedHtml, remountReactionEmbed, whenEmbedHostVisible, whenNearViewport } from "./reactions.ts";
import { exportFileName } from "./modes.ts";
import { appendAll, orderByIds, PHOTO_MAX_COUNT, removeById, sameIdOrder, takeUpToPhotoCap } from "./photo-list.ts";
import {
  HEIC_UNSUPPORTED_MESSAGE,
  loadPhotos,
  revokePhotos,
  selectImageFiles,
  type LoadedPhoto,
} from "./photos.ts";
import { setPhotoThumbsHandlers, setPhotoThumbsState } from "./photo-thumbs-store.ts";
import { PREVIEW_FPS, previewStartTrigger, startVideoPaintLoop } from "./playback.ts";
import { studioTrace } from "./perf-trace.ts";
import {
  formatPreviewClock,
  PREVIEW_MUTED_DEFAULT,
  previewSurfaceChromeAction,
  shouldLoopPreviewPlayback,
  shouldRevealPreviewChrome,
  shouldSeekPreviewToStart,
  shouldTrackPreviewStart,
  syncMuteControl,
} from "./preview.ts";
import { setPreviewChromeState } from "./preview-chrome-store.ts";
import { downloadBlob } from "./recorder.ts";
import { reloadPage } from "./reload.ts";
import { reportError } from "./sentry.ts";
import { canShareFiles, shareVideoFile, videoFileForShare } from "./share.ts";
import { getFeedback, setFeedbackState, type FeedbackPlace } from "./feedback-store.ts";
import { isolateVolatileChrome, setTextIfChanged } from "./translate-guard.ts";
import { slotsForStyle, type CutTimeline } from "./timeline.ts";

type StatusKind = "idle" | "busy" | "error";

function checkedNamedValue(inputs: readonly HTMLInputElement[], name: string): string | undefined {
  return inputs.find((input) => input.name === name && input.checked)?.value;
}

export type ExportActions = {
  cancel: () => void;
  save: () => void;
  close: () => void;
  syncClose: () => void;
};

export type BootOptions = {
  locale?: Locale;
  onExportActionsReady?: (actions: ExportActions) => void;
  preparePhotoThumbs?: () => Promise<void>;
  onPhotoDropReady?: (add: (files: File[]) => void) => void;
};

export async function boot(root: HTMLElement, options: BootOptions = {}): Promise<void> {
  const cookie = typeof document === "undefined" ? "" : document.cookie;
  const languages =
    typeof navigator === "undefined"
      ? []
      : navigator.languages.length > 0
        ? [...navigator.languages]
        : [navigator.language];
  const dest = localeRedirectLocation(
    location.pathname,
    location.search,
    cookie,
    languages.join(","),
    typeof navigator === "undefined" ? "" : navigator.userAgent,
  );
  if (dest) {
    location.replace(dest);
    return;
  }

  const locale =
    options.locale ?? parseAppPath(location.pathname)?.locale ?? localeFromLanguageTags(languages) ?? DEFAULT_LOCALE;
  const msg = (key: Parameters<typeof t>[1], vars?: Record<string, string | number>) => t(locale, key, vars);

  const timelinesPromise = loadTimelines();
  let timelines: Record<AspectMode, CutTimeline> | null = null;
  const ensureTimelines = async () => {
    timelines ??= await timelinesPromise;
    return timelines;
  };

  const benchFlags = readPreviewBenchFlags(typeof location === "undefined" ? "" : location.search);
  let compositor: Compositor | null = null;
  let compositorPromise: Promise<Compositor> | null = null;
  let editorFailed = false;
  let photos: LoadedPhoto[] = [];
  let chromeOpen = false;
  let chromeTimer = 0;
  let photosBusy = false;
  let playing = false;
  let recording = false;
  let exportAbort: AbortController | null = null;
  let pendingExport: { blob: Blob; filename: string; mime: string; extension: string } | null = null;
  let sharingExport = false;
  let previewTracked = false;
  let previewMuted = PREVIEW_MUTED_DEFAULT;
  let playbackBusy = false;
  let openingPose: "pending" | "poster" | "off" = "pending";
  let playGen = 0;
  let suppressPlayUntil = 0;
  let stopLoop: (() => void) | null = null;
  let aspectResume: { play: boolean; time: number; tracked: boolean } | null = null;
  // トップに戻るたびに増やす。読み込み途中の写真を、捨てたあとの編集へ持ち込まない。
  let photoSession = 0;
  let resetAfterExport = false;

  const stage = must(root, "#stage");
  const previewTransport = must(root, "#previewTransport");
  const pickerLabel = must(root, "#pickerLabel");
  const photoFeedback = must(root, "#photoFeedback");
  const previewFeedback = must(root, "#previewFeedback");
  const saveFeedback = must(root, "#saveFeedback");
  const saveBtn = must(root, "#saveBtn") as HTMLButtonElement;
  const picker = must(root, "#picker") as HTMLInputElement;
  const previewSeek = must(root, "#previewSeek") as HTMLInputElement;
  const previewTime = must(root, "#previewTime");
  const studioEmpty = must(root, "#studioEmpty") as HTMLButtonElement;
  const exportPanel = must(root, "#exportPanel") as HTMLDialogElement;
  const exportTitle = must(root, "#exportTitle");
  const exportStatus = must(root, "#exportStatus");
  const exportProgress = must(root, "#exportProgress") as HTMLProgressElement;
  const exportProgressLabel = must(root, "#exportProgressLabel");
  const exportKeepOpen = must(root, "#exportKeepOpen");
  const cancelExportBtn = must(root, "#cancelExportBtn") as HTMLButtonElement;
  const downloadExportBtn = must(root, "#downloadExportBtn") as HTMLButtonElement;
  const closeExportBtn = must(root, "#closeExportBtn") as HTMLButtonElement;
  const previewToggle = must(root, "#previewToggle") as HTMLButtonElement;
  const muteBtn = must(root, "#muteBtn") as HTMLButtonElement;
  const benchFlag = document.createElement("p");
  benchFlag.id = "benchFlag";
  benchFlag.hidden = !benchFlags.bench;
  benchFlag.style.cssText = "margin:0.4rem 0 0;font-size:0.78rem;color:#5c5146";
  stage.closest(".studio-stage")?.after(benchFlag);
  const aspectInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="aspect"]')];
  const swapInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="swap"]')];
  const filterInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="filter"]')];
  const lightInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="light"]')];
  let lighting = (checkedNamedValue(lightInputs, "light") ?? DEFAULT_LIGHTING) === "on";
  const colorFilterInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="color_filter"]')];
  const colorFilterValue = checkedNamedValue(colorFilterInputs, "color_filter");
  let colorFilter: ColorFilter = normalizeColorFilter(colorFilterValue ?? DEFAULT_COLOR_FILTER);
  for (const input of colorFilterInputs) input.checked = input.value === colorFilter;
  const characterInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="character"]')];

  const aspectValue = checkedNamedValue(aspectInputs, "aspect");
  const swapValue = checkedNamedValue(swapInputs, "swap");
  const filterValue = checkedNamedValue(filterInputs, "filter");
  let mode: AspectMode = aspectValue && isAspectMode(aspectValue) ? aspectValue : DEFAULT_ASPECT;
  let swapStyle: SwapStyle = swapValue && isSwapStyle(swapValue) ? swapValue : DEFAULT_SWAP_STYLE;
  let imageFilter: ImageFilter = filterValue && isImageFilter(filterValue) ? filterValue : DEFAULT_IMAGE_FILTER;
  const savedSize: unknown = history.state?.manualCharacterSize;
  let characterSize = typeof savedSize === "string" && isCharacterSize(savedSize) ? savedSize : RECOMMENDED_CHARACTER_SIZE[mode];
  const clearManualSize = () => {
    if (history.state?.manualCharacterSize) {
      history.replaceState({ ...history.state, manualCharacterSize: null }, "");
    }
  };
  const stageScale = () => previewResolutionScale(mode, stage.clientWidth, window.devicePixelRatio);
  const video = createTemplateVideo(mode);
  stage.dataset.aspect = mode;
  document.body.append(video);

  const syncMuteChrome = () => {
    syncMuteControl(muteBtn, previewMuted, locale);
    muteBtn.setAttribute("aria-pressed", previewMuted ? "false" : "true");
  };

  // 縦も横も landscape.mp4 の映像と音声をこの 1 本で出す。
  // 書き出し中に muted を false→true へ戻すと、WebKit は seeking のまま seeked を出さない。
  const applyPreviewMute = () => {
    if (!recording) {
      video.muted = previewMuted;
      video.volume = 1;
    }
    syncMuteChrome();
  };

  const attachCompositorCanvas = (created: Compositor) => {
    if (created.canvas.isConnected) return;
    stage.prepend(created.canvas);
    created.canvas.setAttribute("aria-hidden", "true");
    created.canvas.removeAttribute("aria-label");
  };

  const ensureCompositor = (): Promise<Compositor> => {
    // サムネイルも編集画面で先に読み、写真の確定後に遅延 import が失敗するのを防ぐ。
    compositorPromise ??= Promise.all([import("./compositor.ts"), options.preparePhotoThumbs?.()])
      .then(async ([{ createCompositor, prepareSongCreditFont }]) => {
        await prepareSongCreditFont();
        const created = createCompositor({
          locale,
          resolutionScale: stageScale(),
          createKeyer: benchFlags.forceCpuKeying ? () => null : undefined,
        });
        if (mode !== DEFAULT_ASPECT) created.setAspect(mode);
        attachCompositorCanvas(created);
        compositor = created;
        return created;
      })
      .catch((error: unknown) => {
        compositorPromise = null;
        throw error;
      });
    return compositorPromise;
  };

  isolateVolatileChrome(photoFeedback);
  isolateVolatileChrome(previewFeedback);
  isolateVolatileChrome(saveFeedback);
  isolateVolatileChrome(benchFlag);
  isolateVolatileChrome(exportStatus);
  isolateVolatileChrome(exportProgressLabel);

  const timeline = () => {
    if (!timelines) throw new Error(msg("statusCutsMissing"));
    return timelines[mode];
  };

  const setFeedback = (place: FeedbackPlace, text: string, kind: StatusKind = "idle") => {
    setFeedbackState(place, { text, kind });
  };

  const clearFeedback = (place: FeedbackPlace) => {
    setFeedback(place, "");
  };

  const loadTemplate = () => {
    if (recording) return;
    // 写真や設定はそのまま。動画以外のエラーは消さない。
    for (const place of ["preview", "save"] as const) {
      if (getFeedback(place).action?.run === loadTemplate) clearFeedback(place);
    }
    beginTemplateVideoLoad(video);
  };

  const setErrorFeedback = (place: FeedbackPlace, error: unknown, fallback: Parameters<typeof t>[1]) => {
    reportError(error);
    setFeedbackState(place, {
      text: messageFromError(locale, error, fallback),
      kind: "error",
      action: place !== "photo" && video.error ? { label: msg("retryTemplate"), run: loadTemplate } : undefined,
    });
  };

  const syncAspectRadios = (value: AspectMode) => {
    for (const input of aspectInputs) {
      input.checked = input.value === value;
    }
    syncOptions(root);
  };

  const syncSwapRadios = (value: SwapStyle) => {
    for (const input of swapInputs) {
      input.checked = input.value === value;
    }
    syncOptions(root);
  };

  const syncFilterRadios = (value: ImageFilter) => {
    for (const input of filterInputs) {
      input.checked = input.value === value;
    }
    syncOptions(root);
  };

  const syncCharacterRadios = (value: CharacterSize) => {
    for (const input of characterInputs) {
      input.checked = input.value === value;
    }
    syncOptions(root);
  };
  syncCharacterRadios(characterSize);

  const photosLocked = () => recording || photosBusy || editorFailed;

  const syncPickerLabel = (count: number) => {
    if (count === 0) {
      pickerLabel.textContent = msg("makerPickPhotos");
      return;
    }
    pickerLabel.textContent =
      count >= PHOTO_MAX_COUNT ? msg("makerPhotosFull", { n: PHOTO_MAX_COUNT }) : msg("makerAddPhotos");
  };

  const renderThumbs = () => {
    // 書き出し中にトップへ戻ったら、本リセットを待たずに画面だけ選ぶ前に戻す。
    const shown = resetAfterExport ? [] : photos;
    setPhotoThumbsState({
      photos: shown.map((photo) => ({ id: photo.id, name: photo.name, thumbUrl: photo.thumbUrl })),
      locked: photosLocked(),
    });
    studioEmpty.hidden = shown.length > 0;
    studioEmpty.disabled = picker.disabled;
    syncPickerLabel(shown.length);
    if (shown.length === 0) {
      chromeOpen = false;
      window.clearTimeout(chromeTimer);
      chromeTimer = 0;
      stage.removeAttribute("data-chrome");
    }
  };

  const canUse = () => photos.length > 0 && !video.error && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;

  const isPreviewPlaying = () => playing || (!video.paused && !video.ended);

  const armChromeTimer = () => {
    window.clearTimeout(chromeTimer);
    chromeTimer = 0;
    if (!chromeOpen || !isPreviewPlaying()) return;
    chromeTimer = window.setTimeout(() => {
      if (!chromeOpen || !isPreviewPlaying()) return;
      chromeOpen = false;
      stage.removeAttribute("data-chrome");
    }, 4000);
  };

  const setChromeOpen = (open: boolean) => {
    chromeOpen = open && photos.length > 0;
    if (chromeOpen) stage.setAttribute("data-chrome", "open");
    else stage.removeAttribute("data-chrome");
    armChromeTimer();
  };

  const refreshButtons = () => {
    const ready = canUse();
    const locked = photosLocked();
    const saveDisabled = recording || sharingExport || !ready;
    saveBtn.disabled = saveDisabled;
    muteBtn.disabled = recording;
    picker.disabled = locked || photos.length >= PHOTO_MAX_COUNT;
    renderThumbs();
    const active = isPreviewPlaying();
    stage.setAttribute("aria-pressed", active ? "true" : "false");
    setPreviewChromeState({ playing: active, enabled: ready && !recording });
    if (shouldRevealPreviewChrome({ ready, playing: active, recording })) setChromeOpen(true);
    for (const input of aspectInputs) {
      input.disabled = recording;
    }
    for (const input of swapInputs) {
      input.disabled = recording;
    }
    for (const input of filterInputs) {
      input.disabled = recording;
    }
    for (const input of lightInputs) input.disabled = recording;
    for (const input of colorFilterInputs) {
      input.disabled = recording;
    }
    for (const input of characterInputs) {
      input.disabled = recording;
    }
    armChromeTimer();
  };

  const paintSamples: number[] = [];
  let paintClockStart = 0;

  const paint = (time?: number, character?: CharacterFrame) => {
    if (!compositor || !timelines) return;
    const exporting = recording;
    const watchPreview =
      !exporting && (studioTrace.wantsPaintSample() || studioTrace.waitingForMovingPaint());
    const timing = benchFlags.bench || watchPreview;
    const started = timing ? performance.now() : 0;
    const cuts = timeline();
    compositor.draw(video, photos, cuts, time, swapStyle, imageFilter, character, characterSize, colorFilter, lighting);
    const duration = timing ? performance.now() - started : 0;
    if (benchFlags.bench) {
      if (paintClockStart === 0) paintClockStart = started;
      paintSamples.push(duration);
    }
    refreshBenchFlag();
    if (exporting) return;
    studioTrace.noteCompositePaint({
      currentTime: video.currentTime,
      paused: video.paused === true,
      exporting: false,
      templateReady: video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
      hasPhotos: photos.length > 0,
      timelinesReady: true,
      compositorReady: true,
    });
    if (watchPreview && studioTrace.wantsPaintSample() && video.paused !== true) {
      studioTrace.notePaintSample(duration);
    }
  };

  // 最初の白い 1 コマでは色を選べず、頭しか映らない。写真と動画が揃ったら
  // 同じプレイヤーで最初の頂点を一度だけ見せる。追加・並べ替えでは頭出ししない。
  const showOpeningPose = () => {
    if (openingPose !== "pending" || recording || !canUse() || !video.paused) return;
    const cuts = timeline();
    const slots = slotsForStyle(cuts, swapStyle);
    const time = (JUMP_RISE_FRAMES + .25) / (cuts.fps || EXPORT_FPS);
    if (swapStyle !== "jump" || slots !== cuts.jumpSlots || !(slots[1] > time && video.duration > time)) return;
    openingPose = "poster";
    const session = photoSession;
    const show = () => {
      if (openingPose !== "poster" || session !== photoSession || recording) return;
      paint();
      syncSeek();
      refreshButtons();
    };
    // ポスターは任意。シークできなくても読み込めたフレームのまま編集を続ける。
    void seekVideo(video, time).then(show, show);
  };

  const applyPhotoOrder = (ids: readonly string[]) => {
    const next = orderByIds(photos, ids);
    if (sameIdOrder(photos, next)) return;
    photos = next;
    renderThumbs();
    paint();
  };

  const removePhoto = (id: string) => {
    if (photosLocked()) return;
    const { removed, rest } = removeById(photos, id);
    if (!removed) return;
    photos = rest;
    revokePhotos([removed]);
    renderThumbs();
    paint();
    refreshButtons();
    clearFeedback("photo");
  };

  setPhotoThumbsHandlers({
    onReorder: applyPhotoOrder,
    onRemove: removePhoto,
  });
  renderThumbs();

  const benchSnapshot = () => {
    const elapsed = paintClockStart === 0 ? 0 : performance.now() - paintClockStart;
    const paints = summarizePaintSamples(paintSamples, elapsed, PREVIEW_FPS);
    const debug = compositor?.keyingDebug() ?? {
      backend: "cpu" as const,
      context: "none" as const,
      renderer: "",
      vendor: "",
      software: false,
    };
    return {
      keying: compositor?.keying ?? "cpu",
      forcedCpu: benchFlags.forceCpuKeying,
      resolutionScale: compositor?.resolutionScale() ?? stageScale(),
      aspect: mode,
      ...debug,
      paints,
    };
  };

  const refreshBenchFlag = () => {
    if (!benchFlags.bench) return;
    const snap = benchSnapshot();
    const renderer = snap.renderer ? ` / ${snap.renderer}` : "";
    const soft = snap.software ? " software" : "";
    setTextIfChanged(
      benchFlag,
      `bench keying=${snap.keying}${soft}${renderer} scale=${snap.resolutionScale} n=${snap.paints.n}`,
    );
  };

  if (benchFlags.bench && typeof window !== "undefined") {
    Object.assign(window, {
      __anoneBench: {
        snapshot: benchSnapshot,
        reset() {
          paintSamples.length = 0;
          paintClockStart = 0;
        },
      },
    });
  }

  // 回転、シートの開閉、DPR 変更。保存中にキャンバスを縮めない。
  const resizePreview = () => {
    if (!compositor || recording || !photos.length || !stage.clientWidth) return;
    const scale = stageScale();
    if (scale === compositor.resolutionScale()) return;
    compositor.setResolutionScale(scale);
    paint();
  };
  let resizeFrame = 0;
  const schedulePreviewSize = () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      resizePreview();
    });
  };
  const stageObserver = new ResizeObserver(schedulePreviewSize);
  stageObserver.observe(stage);
  window.addEventListener("resize", schedulePreviewSize);

  const haltLoop = () => {
    stopLoop?.();
    stopLoop = null;
  };

  const startLoop = async () => {
    haltLoop();
    stopLoop = startVideoPaintLoop(video, paint);
  };

  const analyticsParams = () => videoEventParams(mode, swapStyle, imageFilter, colorFilter);

  const trackPreviewStart = () => {
    if (!shouldTrackPreviewStart({ event: "start", recording, trackedThisPlayback: previewTracked })) {
      return;
    }
    previewTracked = true;
    trackEvent(VIDEO_PREVIEW_EVENT, analyticsParams());
  };

  const stopPlayback = () => {
    studioTrace.onPreviewStop("stop");
    playGen += 1;
    playbackBusy = false;
    playing = false;
    previewTracked = false;
    haltLoop();
    video.pause();
    refreshButtons();
  };

  const pausePlayback = () => {
    studioTrace.onPreviewStop("stop");
    playGen += 1;
    playbackBusy = false;
    playing = false;
    suppressPlayUntil = Date.now() + 350;
    haltLoop();
    video.pause();
    paint();
    refreshButtons();
  };

  const startPlayback = async (fromStart: boolean, entry: "user" | "aspect_resume" = "user") => {
    if (recording || playbackBusy || !canUse()) return;
    if (!fromStart && Date.now() < suppressPlayUntil) return;
    const fromPoster = openingPose === "poster";
    openingPose = "off";
    // await より前。play() がジェスチャの外に出ると WebKit は拒否し、ミュート解除でも戻らない。
    applyPreviewMute();
    playbackBusy = true;
    const gen = (playGen += 1);
    const durationAtStart = Number.isFinite(video.duration) ? video.duration : 0;
    const attempt = studioTrace.beginPreviewStart({
      trigger: previewStartTrigger({
        aspectResume: entry === "aspect_resume",
        fromStart: fromStart || fromPoster,
        ended: video.ended,
        currentTime: video.currentTime,
        duration: durationAtStart,
      }),
      aspect: mode,
      effect: swapStyle,
      filter: imageFilter,
      color_filter: colorFilter,
      character_size: characterSize,
      has_photos: photos.length > 0,
    });
    try {
      await ensureTimelines();
      if (gen !== playGen) {
        studioTrace.finishPreviewStartIfCurrent(attempt, "superseded", { end_reason: "superseded" });
        return;
      }
      trackPreviewStart();
      applyPreviewMute();
      const rewindRequired = shouldSeekPreviewToStart({
        fromStart,
        ended: video.ended,
        currentTime: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      });
      studioTrace.annotatePreviewStart({ rewind_required: rewindRequired });
      if (rewindRequired) {
        compositor?.resetCharacter();
        await rewindCharacterVideo(video, () => gen === playGen);
      }
      if (gen !== playGen) {
        studioTrace.finishPreviewStartIfCurrent(attempt, "superseded", { end_reason: "superseded" });
        return;
      }
      markCharacterVideoUsed(video);
      playing = true;
      clearFeedback("preview");
      refreshButtons();
      await startLoop();
      if (gen !== playGen) {
        studioTrace.finishPreviewStartIfCurrent(attempt, "superseded", { end_reason: "superseded" });
        return;
      }
      const playSpan = studioTrace.openPreviewChild("preview.play_request");
      try {
        // 最初だけ 0 秒へ。load() し直さず、ジェスチャ内で再生する。シーク直後は
        // Chromium の readyState が下がるので、操作を有効にした後で頭出しする。
        if (fromPoster) video.currentTime = 0;
        await video.play();
        playSpan?.end("success");
      } catch (error) {
        playSpan?.end(error instanceof Error && error.name === "AbortError" ? "cancelled" : "error");
        throw error;
      }
      if (gen !== playGen) {
        video.pause();
        studioTrace.finishPreviewStartIfCurrent(attempt, "superseded", { end_reason: "superseded" });
        return;
      }
      video.blur();
      studioTrace.armFirstMovingPaint(video.currentTime);
    } catch (error) {
      if (gen !== playGen) {
        studioTrace.finishPreviewStartIfCurrent(attempt, "superseded", { end_reason: "superseded" });
        return;
      }
      studioTrace.finishPreviewStartIfCurrent(attempt, "error");
      playing = false;
      previewTracked = false;
      haltLoop();
      refreshButtons();
      setErrorFeedback("preview", error, "statusPlayFailed");
    } finally {
      if (gen === playGen) playbackBusy = false;
    }
  };

  const syncSeek = () => {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    previewSeek.max = String(duration > 0 ? duration : 1);
    previewSeek.disabled = recording || !!video.error || duration <= 0;
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (!seeking) {
      previewSeek.value = String(duration > 0 ? Math.min(duration, Math.max(0, time)) : 0);
    }
    const shown = seeking ? Number(previewSeek.value) : time;
    previewTime.textContent = formatPreviewClock(shown, duration);
  };

  let seeking = false;
  let seekGen = 0;
  const scrubTo = (time: number) => {
    if (recording || !Number.isFinite(time)) return;
    if (isPreviewPlaying() || playbackBusy) pausePlayback();
    openingPose = "off";
    suppressPlayUntil = 0; // シーク後の再生は停止ボタンの二重タップではない。
    const gen = ++seekGen;
    // 追い越されたシークは currentTime がずれて「シークがタイムアウトしました」になる。
    // 待ちを捨てる。タイマーの再試行はしない（背面タブではタイマーが止まる）。
    void seekVideo(video, time).then(
      () => {
        if (gen !== seekGen) return;
        paint();
        refreshButtons();
      },
      (error: unknown) => {
        if (gen !== seekGen || isAbortError(error)) return;
        setErrorFeedback("preview", error, "statusPlayFailed");
      },
    );
  };

  const setExportProgress = (percent: number) => {
    const value = Math.min(100, Math.max(0, percent));
    exportProgress.value = value;
    setTextIfChanged(exportProgressLabel, msg("exportPercent", { percent: value }));
    setTextIfChanged(exportStatus, "");
    exportStatus.hidden = true;
  };

  const fileShareAvailable = () => {
    if (!pendingExport) return false;
    const nav = typeof navigator === "undefined" ? undefined : navigator;
    return canShareFiles(nav, [videoFileForShare(pendingExport.blob, pendingExport.filename, pendingExport.mime)]);
  };

  const setExportPhase = (phase: "busy" | "done") => {
    exportPanel.dataset.exportPhase = phase;
    exportTitle.textContent = phase === "done" ? msg("exportDoneTitle") : msg("exportTitle");
    exportKeepOpen.hidden = phase !== "busy";
    cancelExportBtn.hidden = phase !== "busy";
    downloadExportBtn.hidden = phase !== "done";
    downloadExportBtn.classList.remove("ghost");
    closeExportBtn.hidden = phase !== "done";
    if (phase === "done") exportPanel.removeAttribute("aria-describedby");
    else exportPanel.setAttribute("aria-describedby", "exportKeepOpen");
  };

  const revealExportPanel = () => {
    if (!exportPanel.open) exportPanel.showModal();
    exportPanel.dataset.open = "true";
  };

  const openExportPanel = () => {
    clearFeedback("save");
    pendingExport = null;
    cancelExportBtn.disabled = false;
    setExportPhase("busy");
    setExportProgress(0);
    revealExportPanel();
    exportPanel.focus({ preventScroll: true });
  };

  const closeExportPanel = () => {
    const wasOpen = exportPanel.dataset.open === "true";
    pendingExport = null;
    // close イベントより先に解除し、アプリ自身の閉鎖では開き直さない。
    delete exportPanel.dataset.open;
    if (exportPanel.open) exportPanel.close();
    if (wasOpen) saveBtn.focus({ preventScroll: true });
  };

  const syncExportPanelClose = () => {
    // 遅れて届いた close と、アプリ自身が閉じた場合は処理しない。
    if (exportPanel.open || exportPanel.dataset.open !== "true") return;
    if (exportPanel.dataset.exportPhase === "busy") {
      // Esc 連打などで cancel を抑止できなくても、生成を継続してモーダルを戻す。
      revealExportPanel();
      exportPanel.focus({ preventScroll: true });
    } else {
      closeExportPanel();
    }
  };

  const cancelExport = () => {
    if (!exportAbort) return;
    exportAbort.abort();
    cancelExportBtn.disabled = true;
  };

  let exportSaveTracked = false;
  const trackExportSaved = () => {
    if (exportSaveTracked) return;
    exportSaveTracked = true;
    trackEvent(VIDEO_SAVE_EVENT, analyticsParams());
  };

  const showExportReady = () => {
    setExportProgress(100);
    setExportPhase("done");
  };

  const downloadPendingExport = (pending: NonNullable<typeof pendingExport>) => {
    downloadBlob(pending.blob, pending.filename);
    trackExportSaved();
  };

  const savePendingExport = async () => {
    if (!pendingExport || sharingExport) return;
    const pending = pendingExport;
    if (!fileShareAvailable()) {
      downloadPendingExport(pending);
      return;
    }
    sharingExport = true;
    refreshButtons();
    downloadExportBtn.disabled = true;
    try {
      const outcome = await shareVideoFile({
        blob: pending.blob,
        filename: pending.filename,
        mime: pending.mime,
        navigator: typeof navigator === "undefined" ? undefined : navigator,
      });
      if (outcome === "cancelled") return;
      if (outcome === "shared") {
        trackExportSaved();
        return;
      }
      if (pendingExport !== pending) return;
      downloadPendingExport(pending);
    } finally {
      sharingExport = false;
      downloadExportBtn.disabled = false;
      if (pendingExport === pending) setExportPhase("done");
      refreshButtons();
    }
  };

  const showEditorLoadError = (error: unknown) => {
    // 画面を開いた処理と写真選択が同じ読み込みを待っていても、案内と報告は一度だけ。
    if (editorFailed || activeView !== "studio") return;
    editorFailed = true;
    reportError(error);
    setFeedbackState("photo", {
      kind: "error",
      text: msg("makerEditorFailed"),
      action: { label: msg("makerReload"), run: reloadPage },
    });
    refreshButtons();
  };

  const armStudio = () => {
    loadTemplate();
    const resources = studioTrace.openPreviewResourcesSpan();
    void ensureCompositor()
      .then(() => {
        resources?.end("success");
        paint();
        syncSeek();
      })
      .catch((error: unknown) => {
        resources?.end("error");
        studioTrace.finishPreviewOpen("error");
        if (!compositor) showEditorLoadError(error);
        else setErrorFeedback("preview", error, "statusPreviewOpenFailed");
      });
  };

  let studioEntered = false;
  let makerReactionsMounted = false;
  let stopWatchingReactions: (() => void) | null = null;
  let activeView: AppView | null = null;
  let embedPaintGen = 0;
  const focusViewHeading = (view: AppView) => {
    const heading =
      view === "studio"
        ? root.querySelector<HTMLElement>("#studioTitle")
        : root.querySelector<HTMLElement>("#makerTitle");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({
      preventScroll: true,
      focusVisible: false,
    } as FocusOptions & { focusVisible?: boolean });
  };
  const applyView = async (view: AppView) => {
    if (view === "privacy" || view === "terms") {
      const next = `${pathForApp(locale, view)}${location.search}`;
      if (`${location.pathname}${location.search}` !== next) location.assign(next);
      return;
    }
    const makerView = must(root, "#makerView");
    const studioView = must(root, "#studioView");
    makerView.hidden = view !== "maker";
    studioView.hidden = view !== "studio";
    document.title = documentTitleForView(view, locale);
    syncLanguageNav(root, locale, view);
    const enteringStudio = view === "studio" && activeView !== "studio";
    if (view !== "studio") {
      const leavingStudio = activeView === "studio";
      studioTrace.onLeaveStudio();
      stopPlayback();
      cancelExport();
      closeExportPanel();
      // 確認ダイアログの「トップに戻る」もブラウザの戻るもここを通る。次は空の選び直しから。
      if (leavingStudio) resetSession();
    }
    const firstPaint = activeView === null;
    if (activeView !== view) {
      const enterStudio = view === "studio";
      activeView = view;
      window.scrollTo(0, 0);
      if (enterStudio) trackEvent(MAKE_OPEN_EVENT);
      if (!firstPaint && (view === "maker" || view === "studio")) {
        focusViewHeading(view);
      }
    }
    const paintGen = ++embedPaintGen;
    stopWatchingReactions?.();
    stopWatchingReactions = null;
    if (view === "studio") {
      if (enteringStudio) {
        // トップで編集を破棄した後、進む・戻るで同じ履歴項目に入り直しても新規扱い。
        if (!firstPaint) clearManualSize();
        const entry = studioEntered ? "reopen" : "initial";
        studioEntered = true;
        studioTrace.beginPreviewOpen({
          entry,
          has_photos: photos.length > 0,
          timelines_ready: timelines != null,
          compositor_ready: compositor != null,
          template_ready: video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
        });
      }
      armStudio();
      return;
    }
    const embed = must(root, "#reactionsEmbed");
    whenEmbedHostVisible(makerView, () => {
      if (paintGen !== embedPaintGen) return;
      const dark = window.matchMedia("(prefers-color-scheme: dark)");
      const paintReactions = () => remountReactionEmbed(embed, reactionEmbedHtml(dark.matches ? "dark" : "light"));
      if (!makerReactionsMounted) {
        stopWatchingReactions = whenNearViewport(embed, () => {
          if (paintGen !== embedPaintGen) return;
          makerReactionsMounted = true;
          // X の iframe にはページの CSS が届かない。編集中の変更はトップに戻ったときに反映する。
          dark.addEventListener("change", () => {
            if (activeView === "maker") paintReactions();
          });
          paintReactions();
        });
        return;
      }
      paintReactions();
    });
  };

  const applyAspect = (next: AspectMode) => {
    if (next === mode) return;
    // 向きを変えた後の再生は、停止ボタンの二重タップではない。
    suppressPlayUntil = 0;
    const inPreview = activeView === "studio";
    const wasPlaying = inPreview && isPreviewPlaying();
    // 縦も横も同じ landscape.mp4。読み直すと currentTime が 0 に戻り、
    // そのあとの play() はジェスチャの外なので WebKit は再生を拒否する。
    const samePicture = templateSrcPath(video.getAttribute("src")) === templateSrcPath(TEMPLATES[next].video);
    if (!samePicture || !wasPlaying) studioTrace.onPreviewStop("settings");
    if (!samePicture) {
      aspectResume = inPreview
        ? { play: wasPlaying, time: video.currentTime, tracked: previewTracked }
        : null;
      playGen += 1;
      playbackBusy = false;
      playing = false;
      haltLoop();
      video.pause();
    }
    if (!inPreview) {
      previewTracked = false;
    }
    mode = next;
    stage.dataset.aspect = mode;
    // 手動の倍率は動画の向きを変えるまで。履歴からも前の倍率を復元しない。
    clearManualSize();
    characterSize = RECOMMENDED_CHARACTER_SIZE[mode];
    syncCharacterRadios(characterSize);
    compositor?.setAspect(mode);
    if (!recording) compositor?.setResolutionScale(stageScale());
    syncAspectRadios(mode);
    video.dataset.templateSrc = TEMPLATES[mode].video;
    video.dataset.templateAudio = TEMPLATES[mode].audio;
    if (samePicture) {
      applyPreviewMute();
      paint();
      refreshButtons();
      return;
    }
    video.removeAttribute("src");
    video.preload = "none";
    applyPreviewMute();
    if (photos.length > 0 || activeView === "studio") {
      loadTemplate();
    }
    refreshButtons();
  };

  const applySwap = (next: SwapStyle) => {
    if (next === swapStyle) return;
    studioTrace.onPreviewStop("settings");
    swapStyle = next;
    syncSwapRadios(swapStyle);
    paint();
  };

  const applyFilter = (next: ImageFilter) => {
    if (next === imageFilter) return;
    studioTrace.onPreviewStop("settings");
    imageFilter = next;
    syncFilterRadios(imageFilter);
    paint();
  };

  const applyLighting = (next: boolean) => {
    for (const input of lightInputs) input.checked = input.value === (next ? "on" : "off");
    syncOptions(root);
    if (next === lighting) return;
    studioTrace.onPreviewStop("settings");
    lighting = next;
    paint();
  };

  const applyColor = (next: ColorFilter) => {
    for (const input of colorFilterInputs) input.checked = input.value === next;
    syncOptions(root);
    if (next === colorFilter) return;
    studioTrace.onPreviewStop("settings");
    colorFilter = next;
    paint();
  };

  const applyCharacterSize = (next: CharacterSize) => {
    if (next === characterSize) return;
    studioTrace.onPreviewStop("settings");
    characterSize = next;
    syncCharacterRadios(characterSize);
    paint();
  };

  /** 写真と設定を捨て、写真を選ぶ前の状態に戻す。 */
  const resetSession = () => {
    // 書き出しはキャンセル済み。描いている途中の写真は閉じず、終わってから捨てる。
    if (recording) {
      resetAfterExport = true;
      renderThumbs();
      return;
    }
    photoSession += 1;
    editorFailed = false;
    photosBusy = false;
    aspectResume = null;
    const dropped = photos;
    photos = [];
    picker.value = "";
    revokePhotos(dropped);
    clearFeedback("photo");
    clearFeedback("preview");
    clearFeedback("save");
    applyAspect(DEFAULT_ASPECT);
    applySwap(DEFAULT_SWAP_STYLE);
    applyFilter(DEFAULT_IMAGE_FILTER);
    applyColor(DEFAULT_COLOR_FILTER);
    applyLighting(DEFAULT_LIGHTING === "on");
    applyCharacterSize(RECOMMENDED_CHARACTER_SIZE[DEFAULT_ASPECT]);
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA && video.currentTime > 0) scrubTo(0);
    openingPose = "pending";
    paint();
    refreshButtons();
  };

  video.addEventListener("loadeddata", () => {
    void (async () => {
      if (recording) return;
      // カット表の取得失敗は boot が報告し、ページの再読み込みを案内する。
      try {
        await ensureTimelines();
      } catch {
        return;
      }
      if (recording) return;
      showOpeningPose();
      paint();
      refreshButtons();
      if (!recording && photos.length === 0) syncSeek();
      const resume = aspectResume;
      aspectResume = null;
      if (!resume || activeView !== "studio" || recording) return;
      previewTracked = resume.tracked;
      try {
        await seekVideo(video, resume.time);
        paint();
        if (resume.play) {
          await startPlayback(false, "aspect_resume");
        } else {
          refreshButtons();
        }
      } catch (error) {
        paint();
        refreshButtons();
        setErrorFeedback("preview", error, "statusPreviewResumeFailed");
      }
    })();
  });
  video.addEventListener("ended", () => {
    if (recording) return;
    if (!shouldLoopPreviewPlayback({ recording, playing })) {
      stopPlayback();
      paint();
      return;
    }
    const gen = playGen;
    void (async () => {
      try {
        compositor?.resetCharacter();
        await rewindCharacterVideo(video, () => gen === playGen);
        if (gen !== playGen || !shouldLoopPreviewPlayback({ recording, playing })) return;
        markCharacterVideoUsed(video);
        paint();
        await video.play();
        if (gen !== playGen) video.pause();
      } catch (error) {
        if (gen !== playGen) return;
        studioTrace.onPreviewStop("stop");
        playing = false;
        previewTracked = false;
        haltLoop();
        video.pause();
        paint();
        refreshButtons();
        setErrorFeedback("preview", error, "statusPlayFailed");
      }
    })();
  });
  video.addEventListener("error", () => {
    if (recording) return;
    const code = video.error?.code;
    setErrorFeedback(
      "preview",
      new Error(code != null ? msg("statusTemplateLoadFailedCode", { code }) : msg("statusTemplateLoadFailed")),
      "statusTemplateLoadFailed",
    );
    stopPlayback();
    syncSeek();
  });

  for (const input of aspectInputs) {
    input.addEventListener("change", () => {
      if (recording || !input.checked || !isAspectMode(input.value)) return;
      applyAspect(input.value);
    });
  }

  for (const input of swapInputs) {
    input.addEventListener("change", () => {
      if (recording || !input.checked || !isSwapStyle(input.value)) return;
      applySwap(input.value);
    });
  }

  for (const input of filterInputs) {
    input.addEventListener("change", () => {
      if (recording || !input.checked || !isImageFilter(input.value)) return;
      applyFilter(input.value);
    });
  }

  for (const input of lightInputs) {
    input.addEventListener("change", () => {
      if (!recording && input.checked) applyLighting(input.value === "on");
    });
  }

  for (const input of colorFilterInputs) {
    input.addEventListener("change", () => {
      if (recording || !input.checked) return;
      applyColor(normalizeColorFilter(input.value));
    });
  }

  for (const input of characterInputs) {
    input.addEventListener("change", () => {
      if (recording || !input.checked || !isCharacterSize(input.value)) return;
      applyCharacterSize(input.value);
      history.replaceState({ ...history.state, manualCharacterSize: input.value }, "");
    });
  }

  const rejectPhotos = (reason: string) => {
    trackEvent(PHOTOS_REJECTED_EVENT, { reason });
  };

  const ingestPhotoFiles = async (incoming: readonly File[]) => {
    if (photosLocked()) return;
    if (incoming.length === 0) return;
    const capped = takeUpToPhotoCap(photos.length, incoming);
    if (capped.length === 0) {
      rejectPhotos("at_cap");
      setFeedback("photo", msg("makerPhotosAtCap", { n: PHOTO_MAX_COUNT }), "error");
      return;
    }
    const imageFiles = selectImageFiles(capped);
    if (imageFiles.length === 0) {
      rejectPhotos("not_image");
      setFeedback("photo", msg("statusPickImages"), "error");
      return;
    }
    loadTemplate();
    photosBusy = true;
    refreshButtons();
    setFeedback("photo", msg("statusPhotosLoading"), "busy");
    const session = photoSession;
    try {
      await ensureCompositor();
      if (session !== photoSession) return;
      const added = await loadPhotos(imageFiles, {
        onProgress: (current, total) => {
          if (session !== photoSession) return;
          setFeedback("photo", msg("statusPhotosLoadingProgress", { current, total }), "busy");
        },
      });
      // 読み込み中にトップへ戻っていたら、この写真は使わない。
      if (session !== photoSession) {
        revokePhotos(added);
        return;
      }
      photos = appendAll(photos, added);
      renderThumbs();
      await ensureTimelines();
      if (session !== photoSession) return;
      showOpeningPose();
      paint();
      if (added.length === 0) {
        rejectPhotos("decode");
        setFeedback("photo", msg("statusPickImages"), "error");
        return;
      }
      trackEvent(PHOTOS_SELECTED_EVENT, { count: added.length });
      clearFeedback("photo");
    } catch (error) {
      if (session !== photoSession) return;
      if (!compositor) return showEditorLoadError(error);
      renderThumbs();
      paint();
      rejectPhotos(error instanceof Error && error.message === HEIC_UNSUPPORTED_MESSAGE ? "heic" : "decode");
      setErrorFeedback("photo", error, "statusLoadFailed");
    } finally {
      // 古い読み込みは、選び直し中の新しいセッションの busy を下ろさない。
      if (session === photoSession) {
        photosBusy = false;
        refreshButtons();
      }
    }
  };

  // ドロップでも選択ダイアログと同じ画像判定・枚数制限・読み込み中のロックを使う。
  options.onPhotoDropReady?.((files) => {
    if (activeView === "studio" && !studioEmpty.hidden && !picker.disabled) void ingestPhotoFiles(files);
  });

  picker.addEventListener("click", () => {
    if (picker.disabled) return;
    trackEvent(PHOTO_PICKER_OPEN_EVENT, undefined, { debounceMs: 600 });
  });

  studioEmpty.addEventListener("click", () => {
    if (studioEmpty.hidden || studioEmpty.disabled || picker.disabled) return;
    picker.click();
  });

  picker.addEventListener("change", () => {
    const files = [...(picker.files ?? [])];
    picker.value = "";
    void ingestPhotoFiles(files);
  });

  const togglePreviewPlay = () => {
    if (isPreviewPlaying() || playbackBusy) {
      pausePlayback();
      return;
    }
    void startPlayback(false);
  };

  stage.addEventListener("click", (event) => {
    if (!studioEmpty.hidden || photos.length === 0) return;
    const target = event.target;
    if (target instanceof Node && (previewTransport.contains(target) || previewToggle.contains(target))) return;
    const action = previewSurfaceChromeAction({ chromeOpen, playing: isPreviewPlaying() });
    if (action === "show") setChromeOpen(true);
    else if (action === "hide") setChromeOpen(false);
  });

  const endSeek = () => {
    seeking = false;
    syncSeek();
  };
  previewSeek.addEventListener("pointerdown", () => {
    seeking = true;
  });
  previewSeek.addEventListener("pointerup", endSeek);
  previewSeek.addEventListener("pointercancel", endSeek);
  previewSeek.addEventListener("change", endSeek);
  previewSeek.addEventListener("input", () => {
    seeking = true;
    scrubTo(Number(previewSeek.value));
    syncSeek();
  });
  video.addEventListener("timeupdate", syncSeek);
  video.addEventListener("durationchange", syncSeek);
  video.addEventListener("loadedmetadata", syncSeek);

  previewToggle.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (previewToggle.disabled) return;
    togglePreviewPlay();
  });

  muteBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    previewMuted = !previewMuted;
    applyPreviewMute();
  });

  options.onExportActionsReady?.({
    cancel: cancelExport,
    save: () => {
      void savePendingExport();
    },
    close: closeExportPanel,
    syncClose: syncExportPanelClose,
  });

  window.addEventListener("beforeunload", (event) => {
    if (!recording) return;
    event.preventDefault();
    event.returnValue = "";
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") studioTrace.onHidden();
  });
  window.addEventListener("pagehide", (event) => {
    studioTrace.onPageHide(event.persisted);
    if (!event.persisted) {
      stageObserver.disconnect();
      cancelAnimationFrame(resizeFrame);
      window.removeEventListener("resize", schedulePreviewSize);
    }
  });

  const startSave = async () => {
    if (recording || sharingExport || photos.length === 0) return;
    studioTrace.onGenerationStart();
    openingPose = "off";
    recording = true;
    stopPlayback();
    // ここでは muted を変えない。offscreen の video を false から true に戻すと、WebKit は seeked を出さない。
    playing = false;
    previewTracked = false;
    video.pause();
    refreshButtons();
    exportSaveTracked = false;
    const controller = new AbortController();
    exportAbort = controller;
    trackEvent(GENERATE_START_EVENT, { count: photos.length });
    openExportPanel();
    try {
      studioTrace.beginExport({
        export_path: "offline",
        aspect: mode,
        effect: swapStyle,
        filter: imageFilter,
        color_filter: colorFilter,
        character_size: characterSize,
        has_photos: true,
      });
      const prepared = await studioTrace.withExportChild("export.prepare", async () => {
        const cuts = (await ensureTimelines())[mode];
        throwIfAborted(controller.signal);
        const duration =
          Number.isFinite(video.duration) && video.duration > 0 ? video.duration : cuts.duration;
        const fps = cuts.fps && cuts.fps > 0 ? cuts.fps : EXPORT_FPS;
        const comp = await ensureCompositor();
        throwIfAborted(controller.signal);
        comp.resetCharacter();
        comp.setResolutionScale(1);
        studioTrace.annotateExport({
          width: comp.canvas.width,
          height: comp.canvas.height,
          fps,
          duration_sec: Math.round(duration * 1000) / 1000,
        });
        return { duration, fps, comp };
      });
      const result = await exportJumpVideo({
        video,
        canvas: prepared.comp.canvas,
        draw: paint,
        duration: prepared.duration,
        fps: prepared.fps,
        audioSrc: TEMPLATES[mode].audio,
        signal: controller.signal,
        onProgress: (progress) => {
          setExportProgress(exportProgressPercent(progress.current, progress.total));
        },
      });
      const filename = exportFileName(mode, swapStyle, result.extension, imageFilter, colorFilter);
      pendingExport = { blob: result.blob, filename, mime: result.mime, extension: result.extension };
      exportAbort = null;
      showExportReady();
      studioTrace.finishExport("success");
      if (exportPanel.dataset.open === "true") downloadExportBtn.focus({ preventScroll: true });
      revealExportPanel();
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        studioTrace.finishExport("cancelled");
        trackEvent(GENERATE_CANCEL_EVENT);
      } else {
        studioTrace.finishExport("error");
        trackEvent(GENERATE_FAIL_EVENT, { reason: generateFailReason(error) });
        setErrorFeedback("save", error, "statusSaveFailed");
      }
    } finally {
      studioTrace.finishExportIfOpen("error");
      exportAbort = null;
      compositor?.setResolutionScale(stageScale());
      recording = false;
      playing = false;
      previewTracked = false;
      haltLoop();
      video.pause();
      applyPreviewMute();
      refreshButtons();
      if (!pendingExport) closeExportPanel();
      paint();
      if (resetAfterExport) {
        resetAfterExport = false;
        resetSession();
      }
    }
  };

  saveBtn.addEventListener("click", () => {
    void startSave();
  });

  const goToView = (view: AppView) => {
    const next = `${pathForApp(locale, view)}${location.search}`;
    if (`${location.pathname}${location.search}` !== next) {
      history.pushState({ view, locale }, "", next);
    }
    void applyView(view);
  };

  const syncViewFromLocation = () => {
    const next = canonicalAppUrl(location);
    if (next) history.replaceState(history.state, "", next);
    return applyView(parseAppLocation(location).view);
  };

  root.addEventListener("click", (event) => {
    if (!(event instanceof MouseEvent) || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a");
    if (!anchor) return;
    const clicked = appPathFromClick(anchor, location.origin);
    if (!clicked) return;
    if (clicked.locale !== locale) {
      persistLocale(clicked.locale);
      return;
    }
    // プライバシーと利用規約は別ページ。メーカー内の表示切替にはしない。
    if (clicked.view === "privacy" || clicked.view === "terms") return;
    event.preventDefault();
    goToView(clicked.view);
  });

  window.addEventListener("popstate", () => {
    void applyView(parseAppView(location));
  });
  window.addEventListener("hashchange", () => {
    void syncViewFromLocation();
  });
  await syncViewFromLocation();
  await ensureTimelines();
  if (benchFlags.bench) await ensureCompositor();
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    paint();
    refreshButtons();
  }
  root.dataset.appReady = "1";
}

export async function loadTimelines(): Promise<Record<AspectMode, CutTimeline>> {
  const [portrait, landscape] = await Promise.all([
    loadTimeline(TEMPLATES.portrait.cuts),
    loadTimeline(TEMPLATES.landscape.cuts),
  ]);
  return { portrait, landscape };
}

export async function loadTimeline(url: string): Promise<CutTimeline> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(t(DEFAULT_LOCALE, "statusCutsFailed"));
  }
  return (await response.json()) as CutTimeline;
}

/** iOS Safari は playsinline が無いとフルスクリーンに逃げる。 */
export function createTemplateVideo(mode: AspectMode): HTMLVideoElement {
  const video = document.createElement("video");
  video.dataset.templateSrc = TEMPLATES[mode].video;
  video.dataset.templateAudio = TEMPLATES[mode].audio;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.preload = "none";
  video.controls = false;
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.tabIndex = -1;
  video.className = "offscreen-video";
  return video;
}

/** 相対 URL と解決後の絶対 URL を同じパスとして比べる。 */
export function templateSrcPath(value: string | null): string {
  if (!value) return "";
  try {
    return new URL(value, "https://anone.local").pathname;
  } catch {
    return value;
  }
}

/** 写真選択やプレビューまでテンプレ本体を取りに行かない。 */
export function beginTemplateVideoLoad(video: HTMLVideoElement): void {
  const src = video.dataset.templateSrc;
  if (!src) return;
  const current = video.getAttribute("src");
  if (!video.error && video.preload === "auto" && templateSrcPath(current) === templateSrcPath(src)) return;
  video.preload = "auto";
  video.src = src;
  video.load();
}

function must(root: ParentNode, selector: string): HTMLElement {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}
