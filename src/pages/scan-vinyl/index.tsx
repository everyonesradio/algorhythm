// ** React/Next.js Imports
import dynamic from "next/dynamic";
import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

// ** Custom Components, Hooks, Utils, etc.
import CandidateSheet from "@/components/candidate-sheet";
import Sheet from "@/components/sheet";
import { useCamera } from "@/hooks/use-camera";
import { useCoverEmbedder } from "@/hooks/use-cover-embedder";
import { useDeviceKey } from "@/hooks/use-device-key";
import type { VinylMatch } from "@/types/api";
import { albumPath } from "@/utils/album-path";
import {
  centerSquareCrop,
  computeGuideCrop,
  cropToImageData,
  frameDifference,
  skipSameScene,
} from "@/utils/frame-crop";
import { api } from "@/utils/trpc";

// ** Icon Imports
import { IoImageOutline, IoSearchOutline } from "react-icons/io5";

// three.js is ~900KB: load it when an album opens, not with the page.
const DigitalAlbum = dynamic(() => import("@/components/digital-album"), {
  ssr: false,
});

const DEFAULT_HINT = "Fill the frame with the cover";
const GUIDE_FRACTION = 0.88;
const EXTRA_FRACTIONS = [1, 0.55];
const UPLOAD_FRACTIONS = [0.95, 0.7, 0.5];
const SCAN_INTERVAL_MS = 150;
const AMBIGUOUS_FRAMES = 6;
const UNKNOWN_FRAMES = 10;
// With no artist to suggest, wait a little longer so a camera pointed at the
// desk doesn't pop the search open straight away.
const UNKNOWN_SEARCH_FRAMES = 20;
const UNKNOWN_COOLDOWN_MS = 20_000;

type ArtistSuggestion = { name: string; mbid: string };

const LOCK_SPRING = { type: "spring", bounce: 0.2, duration: 0.3 } as const;

type Result = {
  scanId: string | null;
  match: VinylMatch;
  others: VinylMatch[];
  identified: boolean;
  entryId?: string | null;
};

const VinylScan = () => {
  const { videoRef, state: cameraState } = useCamera();
  const embedder = useCoverEmbedder();
  const identify = api.vinyl.identify.useMutation();
  const confirm = api.vinyl.confirm.useMutation();
  const pick = api.vinyl.pick.useMutation();
  const removeFind = api.library.remove.useMutation();
  const deviceKey = useDeviceKey();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ambiguousStreak = useRef(0);
  const unknownStreak = useRef(0);
  const pickerDismissedAt = useRef(0);
  const justClosed = useRef<string | null>(null);
  // Artists we offered that weren't picked. Hub artists sit near lots of
  // covers, so don't offer them again this session.
  const passedArtists = useRef(new Set<string>());
  const fileInput = useRef<HTMLInputElement | null>(null);

  const [hint, setHint] = useState(DEFAULT_HINT);
  const [locking, setLocking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [candidates, setCandidates] = useState<{
    scanId: string | null;
    matches: VinylMatch[];
    artistSuggestions: ArtistSuggestion[];
    vector: number[] | null;
  } | null>(null);
  const [candidatesOpen, setCandidatesOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busyUpload, setBusyUpload] = useState(false);
  const [busySearch, setBusySearch] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(
    null
  );
  const [noticeOpen, setNoticeOpen] = useState(false);
  const extraIndex = useRef(0);
  const lastAsked = useRef<{ frame: ImageData; status: string } | null>(null);
  const sameSceneSkips = useRef(0);

  const paused =
    !!result || !!candidates || !!notice || busyUpload || busySearch;
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const showResult = useCallback(
    (
      scanId: string | null,
      matches: VinylMatch[],
      pick = 0,
      identified = true
    ) => {
      setConfirmed(false);
      setCandidatesOpen(false);
      setResult({
        scanId,
        match: matches[pick],
        others: matches.filter((_, i) => i !== pick),
        identified,
      });
      setResultOpen(true);
    },
    []
  );

  const showCandidates = useCallback(
    (
      scanId: string | null,
      matches: VinylMatch[],
      artistSuggestions: ArtistSuggestion[] = [],
      vector: number[] | null = null
    ) => {
      setLocking(false);
      const fresh = artistSuggestions.filter(
        (a) => !passedArtists.current.has(a.mbid)
      );
      setCandidates({ scanId, matches, artistSuggestions: fresh, vector });
      setCandidatesOpen(true);
    },
    []
  );

  const recognise = useCallback(
    async (
      images: ImageData[],
      opts: { log?: boolean; probe?: boolean; known?: number[][] } = {}
    ) => {
      if (!embedder.model) return null;
      const vectors = [...(opts.known ?? [])];
      for (const image of images) vectors.push(await embedder.embed(image));
      if (vectors.length === 0) return null;
      const res = await identify.mutateAsync({
        model: embedder.model,
        vectors,
        log: opts.log,
        probe: opts.probe,
      });
      return { ...res, vector: vectors[0], vectors };
    },
    // identify.mutateAsync is stable across renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [embedder.embed, embedder.model]
  );

  useEffect(() => {
    if (embedder.status !== "ready" || cameraState !== "live") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      if (stopped) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      try {
        if (!pausedRef.current && video && canvas && video.readyState >= 2) {
          const cropAt = (fraction: number) =>
            cropToImageData(
              video,
              computeGuideCrop(
                video.videoWidth,
                video.videoHeight,
                video.clientWidth,
                video.clientHeight,
                fraction
              ),
              canvas
            );
          const frame = cropAt(GUIDE_FRACTION);
          const extra = cropAt(
            EXTRA_FRACTIONS[extraIndex.current++ % EXTRA_FRACTIONS.length]
          );
          // Log (and so get a scanId for) only the frames that can open the
          // picker: one with artist guesses, then the search-only one.
          const mustAsk =
            unknownStreak.current === UNKNOWN_FRAMES - 1 ||
            unknownStreak.current === UNKNOWN_SEARCH_FRAMES - 1;
          if (
            frame &&
            lastAsked.current &&
            skipSameScene({
              lastStatus: lastAsked.current.status,
              diff: frameDifference(frame, lastAsked.current.frame),
              skips: sameSceneSkips.current,
              mustAsk,
            })
          ) {
            sameSceneSkips.current += 1;
            unknownStreak.current += 1;
          } else if (frame) {
            sameSceneSkips.current = 0;
            let res = await recognise([frame], { probe: true });
            if (res && res.status !== "matched" && extra && !stopped) {
              res = await recognise([extra], {
                log: mustAsk,
                known: res.vectors,
              });
            }
            if (res) lastAsked.current = { frame, status: res.status };
            if (res && !pausedRef.current && !stopped) handleLive(res);
          }
        }
      } catch (err) {
        console.error("[scan]", err);
      }
      timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    };

    const handleLive = (res: {
      status: string;
      scanId: string | null;
      matches: VinylMatch[];
      artistSuggestions: ArtistSuggestion[];
      vector: number[];
    }) => {
      if (
        res.status === "matched" &&
        res.matches[0]?.album.id === justClosed.current
      ) {
        setLocking(false);
        setHint("Got that one. Hold up the next record");
      } else if (res.status === "matched" && res.matches[0]) {
        justClosed.current = null;
        ambiguousStreak.current = 0;
        unknownStreak.current = 0;
        setLocking(true);
        setHint(`Found ${res.matches[0].album.title}`);
        showResult(res.scanId, res.matches);
      } else if (res.status === "ambiguous") {
        unknownStreak.current = 0;
        ambiguousStreak.current += 1;
        setLocking(false);
        setHint("Almost… fit the whole cover in the square");
        if (ambiguousStreak.current >= AMBIGUOUS_FRAMES) {
          ambiguousStreak.current = 0;
          showCandidates(
            res.scanId,
            res.matches,
            res.artistSuggestions,
            res.vector
          );
        }
      } else {
        justClosed.current = null;
        ambiguousStreak.current = 0;
        unknownStreak.current += 1;
        setLocking(false);
        setHint(DEFAULT_HINT);
        const coolingDown =
          Date.now() - pickerDismissedAt.current < UNKNOWN_COOLDOWN_MS;
        const fresh = res.artistSuggestions.filter(
          (a) => !passedArtists.current.has(a.mbid)
        );
        if (unknownStreak.current >= UNKNOWN_FRAMES && res.scanId) {
          // Logged scans only; without a guess, open search after a longer
          // streak (the frame before it is logged via mustAsk too).
          const ready =
            fresh.length > 0 || unknownStreak.current >= UNKNOWN_SEARCH_FRAMES;
          if (ready) {
            unknownStreak.current = 0;
            if (!coolingDown) {
              showCandidates(res.scanId, [], fresh, res.vector);
            }
          }
        }
        if (unknownStreak.current >= UNKNOWN_SEARCH_FRAMES) {
          // Reset either way, or every later frame gets searched and logged.
          unknownStreak.current = 0;
        }
      }
    };

    timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [
    embedder.status,
    cameraState,
    recognise,
    showResult,
    showCandidates,
    videoRef,
  ]);

  const showNotice = (title: string, body: string) => {
    setNotice({ title, body });
    setNoticeOpen(true);
  };

  const onUpload = async (file: File) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusyUpload(true);
    try {
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        showNotice(
          "We couldn't open that photo",
          "Try a JPG or PNG, or take a screenshot of the photo and upload that."
        );
        return;
      }
      const crops = UPLOAD_FRACTIONS.map((f) =>
        cropToImageData(
          bitmap,
          centerSquareCrop(bitmap.width, bitmap.height, f),
          canvas
        )
      ).filter((c): c is ImageData => c !== null);
      bitmap.close();

      const res = await recognise(crops, { log: true });
      if (!res) {
        showNotice("Something went wrong", "We couldn't check that photo.");
      } else if (res.status === "matched") {
        showResult(res.scanId, res.matches);
      } else {
        showCandidates(
          res.scanId,
          res.matches,
          res.artistSuggestions,
          res.vector
        );
      }
    } catch (err) {
      console.error("[upload]", err);
      showNotice(
        "Something went wrong",
        "We couldn't check that photo. Please try again in a moment."
      );
    } finally {
      setBusyUpload(false);
    }
  };

  // Skip the wait: log what's in the square now and open the picker on it.
  const searchNow = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return;
    setBusySearch(true);
    try {
      const crops = [GUIDE_FRACTION, ...EXTRA_FRACTIONS]
        .map((f) =>
          cropToImageData(
            video,
            computeGuideCrop(
              video.videoWidth,
              video.videoHeight,
              video.clientWidth,
              video.clientHeight,
              f
            ),
            canvas
          )
        )
        .filter((c): c is ImageData => c !== null);
      const res = await recognise(crops, { log: true });
      if (!res) throw new Error("no result");
      unknownStreak.current = 0;
      ambiguousStreak.current = 0;
      showCandidates(
        res.scanId,
        res.matches,
        res.artistSuggestions,
        res.vector
      );
    } catch (err) {
      console.error("[search]", err);
      showNotice(
        "Something went wrong",
        "We couldn't check that record. Please try again in a moment."
      );
    } finally {
      setBusySearch(false);
    }
  };

  const pickRecord = async (mbid: string) => {
    const scanId = candidates?.scanId;
    if (!scanId) throw new Error("no scan to attach");
    const { album } = await pick.mutateAsync({ scanId, mbid });
    showResult(scanId, [{ album, similarity: 1 }]);
    setConfirmed(true);
  };

  const confirmAlbum = async (scanId: string | null, albumId: string) => {
    setConfirmed(true);
    if (!scanId) return;
    const ok = await confirm
      .mutateAsync({ scanId, albumId })
      .then(() => true)
      .catch(() => false);
    if (!ok) return;
    setResult((r) =>
      r?.scanId === scanId && r.match.album.id === albumId
        ? { ...r, identified: true }
        : r
    );
  };

  // Clear sheet data only after the close animation (unless it reopened).
  const onResultExit = () => {
    if (resultOpen) return;
    justClosed.current = result?.match.album.id ?? null;
    setResult(null);
    setLocking(false);
    setHint(DEFAULT_HINT);
    lastAsked.current = null;
  };
  const onCandidatesExit = () => {
    if (candidatesOpen) return;
    setCandidates(null);
    lastAsked.current = null;
  };
  const onNoticeExit = () => {
    if (noticeOpen) return;
    setNotice(null);
    lastAsked.current = null;
  };

  const statusKey =
    embedder.status === "loading"
      ? "loading"
      : embedder.status === "error"
        ? "error"
        : busyUpload || busySearch
          ? "busy"
          : hint;

  return (
    <div className='relative h-dvh w-full overflow-hidden bg-black text-white'>
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className='absolute inset-0 h-full w-full object-cover'
      />
      <canvas ref={canvasRef} className='hidden' />

      <div className='pointer-events-none absolute inset-0 flex items-center justify-center'>
        <motion.div
          className='rounded-xl border-2 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]'
          style={{
            width: `${GUIDE_FRACTION * 100}vmin`,
            height: `${GUIDE_FRACTION * 100}vmin`,
          }}
          initial={false}
          animate={{
            scale: locking ? 1.03 : 1,
            borderColor: locking
              ? "rgba(110, 231, 183, 1)"
              : "rgba(255, 255, 255, 0.9)",
          }}
          transition={LOCK_SPRING}
        />
      </div>

      <Link
        href='/library'
        className='absolute right-4 top-12 z-30 rounded-full bg-black/60 px-3 py-1.5 text-sm text-white backdrop-blur transition-transform duration-120 active:scale-[0.97]'
      >
        Library
      </Link>
      <div className='pointer-events-none absolute left-0 right-0 top-0 flex flex-col items-center gap-1 p-4 pt-24 text-center'>
        <span className='font-eightbitdragon text-xl'>algoRhythm</span>
        {cameraState === "denied" && (
          <span className='text-sm text-red-300'>
            Camera access was blocked. Allow it in your browser settings, or
            upload a photo below.
          </span>
        )}
        {cameraState === "unavailable" && (
          <span className='text-sm text-red-300'>
            No camera found. Upload a photo of the cover instead.
          </span>
        )}
      </div>

      <div className='absolute bottom-0 left-0 right-0 flex flex-col items-center gap-3 p-6 pb-10'>
        <div className='flex h-9 items-center' aria-live='polite'>
          <AnimatePresence mode='wait' initial={false}>
            <motion.div
              key={statusKey}
              className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm ${
                statusKey === "error" ? "bg-red-900/80" : "bg-black/60"
              }`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              {statusKey === "loading" ? (
                <>
                  <Loader2 className='h-4 w-4 animate-spin' />
                  Loading recognition model {Math.round(embedder.progress)}%
                </>
              ) : statusKey === "error" ? (
                <>Couldn&apos;t load the model: {embedder.error}</>
              ) : statusKey === "busy" ? (
                busySearch ? (
                  "Checking the record…"
                ) : (
                  "Checking your photo…"
                )
              ) : (
                hint
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className='flex flex-wrap items-center justify-center gap-2'>
          {cameraState === "live" && (
            <button
              className='flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-black transition-[transform,opacity] duration-120 active:scale-[0.97] disabled:opacity-50'
              disabled={embedder.status !== "ready" || paused}
              onClick={() => void searchNow()}
            >
              <IoSearchOutline size={18} />
              Search instead
            </button>
          )}
          <button
            className='flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-black transition-[transform,opacity] duration-120 active:scale-[0.97] disabled:opacity-50'
            disabled={embedder.status !== "ready" || busyUpload || busySearch}
            onClick={() => fileInput.current?.click()}
          >
            <IoImageOutline size={18} />
            Upload a photo
          </button>
        </div>
        <input
          ref={fileInput}
          type='file'
          accept='image/*'
          className='hidden'
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void onUpload(file);
          }}
        />
      </div>

      {candidates && (
        <CandidateSheet
          open={candidatesOpen}
          matches={candidates.matches}
          artistSuggestions={candidates.artistSuggestions}
          scanVector={candidates.vector}
          embed={embedder.embed}
          onPickMatch={(i) => {
            const picked = candidates.matches[i];
            showResult(candidates.scanId, candidates.matches, i, false);
            void confirmAlbum(candidates.scanId, picked.album.id);
          }}
          onPickRecord={pickRecord}
          onDismiss={() => {
            for (const a of candidates.artistSuggestions) {
              passedArtists.current.add(a.mbid);
            }
            pickerDismissedAt.current = Date.now();
            setCandidatesOpen(false);
          }}
          onExitComplete={onCandidatesExit}
        />
      )}

      {notice && (
        <Sheet
          open={noticeOpen}
          onClose={() => setNoticeOpen(false)}
          onExitComplete={onNoticeExit}
          label={notice.title}
        >
          <div className='flex flex-col gap-4 pt-1'>
            <div>
              <h2 className='text-lg font-semibold'>{notice.title}</h2>
              <p className='mt-1 text-sm text-black/70'>{notice.body}</p>
            </div>
            <button
              className='flex h-12 items-center justify-center rounded-full bg-black px-5 font-semibold text-white transition-transform duration-120 active:scale-[0.97]'
              onClick={() => setNoticeOpen(false)}
            >
              Try again
            </button>
          </div>
        </Sheet>
      )}

      {result && (
        <DigitalAlbum
          open={resultOpen}
          onClose={() => setResultOpen(false)}
          onExitComplete={onResultExit}
          album={result.match.album}
          confirmed={confirmed}
          scanId={result.scanId}
          identified={result.identified}
          onLibraryEntry={(entryId) => setResult((r) => r && { ...r, entryId })}
          pageHref={albumPath(result.match.album)}
          onConfirm={() =>
            void confirmAlbum(result.scanId, result.match.album.id)
          }
          onReject={
            result.others.length
              ? () => {
                  if (result.entryId && deviceKey) {
                    removeFind.mutate({ entryId: result.entryId, deviceKey });
                  }
                  setResultOpen(false);
                  showCandidates(result.scanId, result.others, []);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};

export default VinylScan;
