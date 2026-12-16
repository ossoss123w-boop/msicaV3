import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FileAudio,
  Heart,
  Link2,
  ListMusic,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Upload,
  XCircle,
} from "lucide-react";
import { extractTransferApi, findTrackCandidatesApi, matchTransferBatchApi } from "@/lib/api";
import {
  HONEYPOT_FIELD_NAME,
  createCooldownGuard,
  isHoneypotFilled,
  validatePlaylistName,
  validateSearchInput,
  validateTransferInput,
} from "@/lib/form-security";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import type { Track, TransferMatchStatus, TransferPlatform, TransferRowResult } from "@/lib/types";
import { OfflinePlaylistButton } from "./offline-button";

const PLATFORMS: { id: TransferPlatform; label: string; hint: string }[] = [
  { id: "spotify", label: "Spotify", hint: "open.spotify.com/playlist/..." },
  { id: "youtube", label: "YouTube / YT Music", hint: "youtube.com/playlist?list=..." },
  { id: "soundcloud", label: "SoundCloud", hint: "soundcloud.com/.../sets/..." },
  { id: "apple_music", label: "Apple Music", hint: "music.apple.com/.../playlist/..." },
  { id: "deezer", label: "Deezer", hint: "deezer.com/playlist/..." },
  { id: "tidal", label: "Tidal", hint: "tidal.com/browse/playlist/..." },
  { id: "file", label: "Archivo (.m3u / .txt / .csv)", hint: "Sube o pega una lista" },
  { id: "text", label: "Texto libre", hint: "Artista - Canción por línea" },
];

type ReviewTab = "all" | TransferMatchStatus;

export function TransferView() {
  const importPlaylist = usePrefs((state) => state.importPlaylist);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const liked = usePrefs((state) => state.liked);
  const setView = usePlayer((state) => state.setView);
  const query = usePlayer((state) => state.query);

  const [selectedPlatform, setSelectedPlatform] = useState<TransferPlatform>("spotify");
  const [inputText, setInputText] = useState("");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [playlistName, setPlaylistName] = useState("");
  const [destination, setDestination] = useState<"playlist" | "likes">("playlist");
  const [busy, setBusy] = useState(false);
  const [phaseLabel, setPhaseLabel] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<TransferRowResult[]>([]);
  const [reviewTab, setReviewTab] = useState<ReviewTab>("all");
  const [savedInfo, setSavedInfo] = useState<{ playlistId?: string; count: number; tracks: Track[] } | null>(null);

  // Manual candidate picker state
  const [pickingRowIdx, setPickingRowIdx] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerResults, setPickerResults] = useState<Track[]>([]);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const cooldownRef = useRef(createCooldownGuard(1500));

  // Auto-fill if the user arrived here from pasting a URL in the search bar
  useEffect(() => {
    if (!inputText && /^https?:\/\//i.test(query.trim())) {
      setInputText(query.trim());
    }
  }, [query, inputText]);

  async function startTransfer(overrideInput?: string, overrideFileName?: string) {
    if (isHoneypotFilled(honeypot)) {
      setError("Solicitud bloqueada por protección antispam.");
      return;
    }
    const cd = cooldownRef.current.canProceed();
    if (!cd.allowed) {
      setError(`Espera ${cd.waitSec}s antes de iniciar otra transferencia.`);
      return;
    }
    const check = validateTransferInput(overrideInput ?? inputText);
    if (!check.ok) {
      setError(check.error ?? "Pega un enlace de playlist o escribe / sube una lista de canciones.");
      return;
    }

    setError(null);
    setSavedInfo(null);
    setRows([]);
    setBusy(true);
    setProgressPct(5);
    setPhaseLabel("Leyendo lista de origen...");

    try {
      const extracted = await extractTransferApi(check.value, overrideFileName ?? fileName, honeypot);
      setPlaylistName(extracted.name || "Lista importada");
      setSelectedPlatform(extracted.platform);

      const total = extracted.items.length;
      if (total === 0) {
        throw new Error("No se encontraron canciones en ese enlace o archivo.");
      }

      setPhaseLabel(`Buscando ${total} canciones en SoundCloud, YouTube Music y Audius...`);
      const BATCH_SIZE = 10;
      const collected: TransferRowResult[] = [];
      const seenTrackIds = new Set<string>();

      for (let i = 0; i < total; i += BATCH_SIZE) {
        const chunk = extracted.items.slice(i, i + BATCH_SIZE);
        const batchRows = await matchTransferBatchApi(chunk, i);
        for (const r of batchRows) {
          let nextStatus = r.status;
          if (r.match?.id) {
            if (seenTrackIds.has(r.match.id)) {
              nextStatus = "duplicate";
            } else {
              seenTrackIds.add(r.match.id);
            }
          }
          collected.push({ ...r, status: nextStatus });
        }
        setRows([...collected]);
        const done = Math.min(total, i + chunk.length);
        setProgressPct(Math.round((done / total) * 100));
        setPhaseLabel(`Emparejadas ${done} de ${total} canciones...`);
      }

      setPhaseLabel("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo transferir esa playlist.");
    } finally {
      setBusy(false);
    }
  }

  function openPicker(row: TransferRowResult) {
    setPickingRowIdx(row.index);
    setPickerQuery(`${row.item.title} ${row.item.artist}`.trim());
    setPickerResults(row.candidates);
    setPickerError(null);
  }

  async function searchCustomCandidate(row: TransferRowResult) {
    const check = validateSearchInput(pickerQuery);
    if (!check.ok) {
      setPickerError(check.error ?? "Escribe al menos 2 caracteres.");
      return;
    }
    setPickerError(null);
    const [titlePart, artistPart] = check.value.includes(" - ")
      ? check.value.split(" - ", 2)
      : [check.value, ""];
    setPickerBusy(true);
    usePrivacyStore.getState().trackEvent("search", check.value);
    try {
      const hits = await findTrackCandidatesApi(
        titlePart?.trim() || row.item.title,
        artistPart?.trim() || row.item.artist,
        row.item.durationSec,
      );
      setPickerResults(hits);
    } finally {
      setPickerBusy(false);
    }
  }

  function applyCandidate(rowIndex: number, track: Track | null) {
    setRows((prev) =>
      prev.map((row) =>
        row.index === rowIndex
          ? {
              ...row,
              match: track,
              status: track ? "matched" : "unmatched",
              confidence: track ? 1 : 0,
            }
          : row,
      ),
    );
    setPickingRowIdx(null);
  }

  function saveTransfer() {
    const matchedTracks: Track[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      if (r.match && r.status !== "unmatched" && r.status !== "duplicate" && !seen.has(r.match.id)) {
        seen.add(r.match.id);
        matchedTracks.push(r.match);
      }
    }
    if (matchedTracks.length === 0) {
      setError("No hay canciones seleccionadas para guardar.");
      return;
    }

    if (destination === "likes") {
      let added = 0;
      for (const track of matchedTracks) {
        if (!liked.includes(track.id)) {
          toggleLike(track);
          added += 1;
        }
      }
      usePrivacyStore.getState().trackEvent("playlist_import", selectedPlatform);
      setSavedInfo({ count: added || matchedTracks.length, tracks: matchedTracks });
      usePlayer.getState().showToast({
        message: `${matchedTracks.length} canciones guardadas en Tus Me gusta`,
        kind: "success",
      });
      return;
    }

    const nameCheck = validatePlaylistName(playlistName || "Lista transferida");
    if (!nameCheck.ok) {
      setError(nameCheck.error ?? "Escribe un nombre válido para la nueva playlist.");
      return;
    }

    const id = importPlaylist(nameCheck.value, matchedTracks);
    if (!id) {
      setError("Escribe un nombre válido para la nueva playlist.");
      return;
    }
    usePrivacyStore.getState().trackEvent("playlist_import", selectedPlatform);
    setSavedInfo({ playlistId: id, count: matchedTracks.length, tracks: matchedTracks });
    usePlayer.getState().showToast({
      message: `Playlist "${nameCheck.value}" creada con ${matchedTracks.length} canciones`,
      kind: "success",
    });
  }

  const counts = {
    all: rows.length,
    matched: rows.filter((r) => r.status === "matched").length,
    review: rows.filter((r) => r.status === "review").length,
    unmatched: rows.filter((r) => r.status === "unmatched").length,
    duplicate: rows.filter((r) => r.status === "duplicate").length,
  };

  const visibleRows = reviewTab === "all" ? rows : rows.filter((r) => r.status === reviewTab);

  return (
    <div className="max-w-5xl mx-auto">
      <div className="library-head">
        <div>
          <p className="kicker flex items-center gap-1.5">
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Transferencia multiplataforma
          </p>
          <h2>Importar playlists de otras plataformas</h2>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">
            Trae tus listas desde Spotify, YouTube / YT Music, SoundCloud, Apple Music, Deezer, Tidal o archivos locales.
          </p>
        </div>
      </div>

      {/* Platform pills */}
      <div className="chips mt-4" role="list" aria-label="Plataformas compatibles">
        {PLATFORMS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`chip !min-h-9 text-xs font-medium ${
              selectedPlatform === p.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
            }`}
            onClick={() => setSelectedPlatform(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Input Stage */}
      <form
        noValidate
        className="panel p-5 mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void startTransfer();
        }}
      >
        <input
          type="text"
          name={HONEYPOT_FIELD_NAME}
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="sr-only"
        />
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label
            htmlFor="transfer-input-text"
            className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)] flex items-center gap-1.5"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>
              Enlace de {PLATFORMS.find((p) => p.id === selectedPlatform)?.label} o lista de canciones
            </span>
          </label>
          <label className="ghost-btn glass !min-h-10 text-xs cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Subir .m3u / .txt / .csv / .json</span>
            <input
              className="sr-file"
              type="file"
              accept=".m3u,.m3u8,.txt,.csv,.json,text/plain"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setFileName(file.name);
                void file.text().then((content) => {
                  setInputText(content);
                  setSelectedPlatform("file");
                  void startTransfer(content, file.name);
                });
                e.target.value = "";
              }}
            />
          </label>
        </div>

        <textarea
          id="transfer-input-text"
          rows={selectedPlatform === "text" || selectedPlatform === "file" ? 5 : 2}
          className="w-full rounded-xl p-3 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)] focus:outline-none focus:border-[var(--color-accent)]"
          value={inputText}
          onChange={(e) => {
            setFileName(undefined);
            setInputText(e.target.value);
            if (error) setError(null);
          }}
          placeholder={
            selectedPlatform === "text" || selectedPlatform === "file"
              ? "Ejemplo:\nQuevedo - Columbia\nThe Weeknd - Blinding Lights\nROSALÍA - MALAMENTE"
              : `Pega aquí el enlace (${PLATFORMS.find((p) => p.id === selectedPlatform)?.hint})`
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
            <FileAudio className="w-4 h-4 text-[var(--color-accent)]" />
            <span>Motor inteligente: empareja con SoundCloud primero + YouTube Music / Audius y permite revisión manual.</span>
          </div>
          <button
            type="submit"
            className="solid-btn"
            disabled={busy}
          >
            {busy ? <Loader2 className="w-4 h-4 spin" /> : <ArrowLeftRight className="w-4 h-4" />}
            <span>{busy ? "Analizando..." : "Analizar y buscar canciones"}</span>
          </button>
        </div>

        {busy ? (
          <div className="space-y-1.5 pt-2">
            <div className="flex items-center justify-between text-xs text-[var(--color-muted)]">
              <span>{phaseLabel}</span>
              <span>{progressPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] overflow-hidden">
              <div
                className="h-full bg-[var(--color-accent)] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>

      {/* Saved Confirmation */}
      {savedInfo ? (
        <div className="panel p-5 mt-4 border-[var(--color-accent)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 text-[var(--color-accent)] shrink-0" />
            <div>
              <strong className="block text-sm font-semibold">
                ¡Transferencia completada! ({savedInfo.count} canciones guardadas)
              </strong>
              <span className="block text-xs text-[var(--color-muted)]">
                Listas para reproducir al instante o descargarlas offline dentro de la app.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <OfflinePlaylistButton tracks={savedInfo.tracks} />
            {savedInfo.playlistId ? (
              <button
                type="button"
                className="solid-btn"
                onClick={() => setView("playlist", { libraryFocus: savedInfo.playlistId })}
              >
                <ListMusic className="w-4 h-4" />
                <span>Abrir playlist</span>
              </button>
            ) : (
              <button type="button" className="solid-btn" onClick={() => setView("likes")}>
                <Heart className="w-4 h-4" />
                <span>Ir a Me gusta</span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* Review Stage */}
      {rows.length > 0 ? (
        <div className="mt-5 space-y-4">
          <div className="panel p-4 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3 flex-1 min-w-[16rem]">
              <div>
                <span className="block text-xs text-[var(--color-muted)] mb-1">Destino</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className={`chip !min-h-9 text-xs ${
                      destination === "playlist" ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                    }`}
                    onClick={() => setDestination("playlist")}
                  >
                    Nueva playlist
                  </button>
                  <button
                    type="button"
                    className={`chip !min-h-9 text-xs ${
                      destination === "likes" ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                    }`}
                    onClick={() => setDestination("likes")}
                  >
                    Me gusta
                  </button>
                </div>
              </div>

              {destination === "playlist" ? (
                <div className="flex-1 min-w-[12rem]">
                  <label className="block text-xs text-[var(--color-muted)] mb-1" htmlFor="transfer-pl-name">
                    Nombre de la nueva playlist
                  </label>
                  <input
                    id="transfer-pl-name"
                    className="w-full rounded-xl px-3 py-2 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                    value={playlistName}
                    onChange={(e) => setPlaylistName(e.target.value)}
                    maxLength={60}
                  />
                </div>
              ) : null}
            </div>

            <button type="button" className="solid-btn" disabled={busy} onClick={saveTransfer}>
              <Check className="w-4 h-4" />
              <span>Guardar {counts.matched + counts.review} canciones</span>
            </button>
          </div>

          {/* Review Status Tabs */}
          <div className="chips" role="tablist" aria-label="Filtrar resultados de transferencia">
            {(
              [
                { id: "all", label: `Todas (${counts.all})` },
                { id: "matched", label: `Encontradas (${counts.matched})` },
                { id: "review", label: `Por revisar (${counts.review})` },
                { id: "unmatched", label: `No encontradas (${counts.unmatched})` },
                { id: "duplicate", label: `Duplicadas (${counts.duplicate})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={reviewTab === t.id}
                className={`chip !min-h-9 text-xs ${
                  reviewTab === t.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                }`}
                onClick={() => setReviewTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Matched / Unmatched Rows */}
          <ul className="space-y-2">
            {visibleRows.map((row) => (
              <li key={row.index} className="panel p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {row.status === "matched" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 [html.light_&]:text-emerald-700 shrink-0" />
                      ) : row.status === "review" ? (
                        <AlertTriangle className="w-4 h-4 text-amber-400 [html.light_&]:text-amber-700 shrink-0" />
                      ) : row.status === "duplicate" ? (
                        <RefreshCw className="w-4 h-4 text-sky-400 [html.light_&]:text-sky-700 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                      )}
                      <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                        Origen #{row.index + 1}: {row.item.title} — {row.item.artist}
                      </span>
                    </div>

                    {row.match ? (
                      <div className="flex items-center gap-3 mt-2">
                        <img
                          className="w-11 h-11 rounded-lg object-cover shrink-0"
                          src={artwork(row.match)}
                          alt={`Portada de ${row.match.title} de ${row.match.artist}`}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={onArtworkError}
                        />
                        <div className="min-w-0">
                          <strong className="block text-sm font-semibold truncate">{row.match.title}</strong>
                          <span className="block text-xs text-[var(--color-muted)] truncate">
                            {row.match.artist}
                            {row.match.duration ? ` · ${formatTime(row.match.duration)}` : ""}
                            {` · ${Math.round(row.confidence * 100)}% coincidencia`}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--color-danger)] mt-1.5">Sin coincidencia automática — elige una manualmente.</p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {row.match ? (
                      <button
                        type="button"
                        className="icon-btn"
                        title="Preescuchar canción"
                        aria-label={`Preescuchar ${row.match.title}`}
                        onClick={() => void playTrack(row.match!, [row.match!])}
                      >
                        <Play className="w-4 h-4" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ghost-btn glass !min-h-9 text-xs"
                      onClick={() => (pickingRowIdx === row.index ? setPickingRowIdx(null) : openPicker(row))}
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{row.match ? "Cambiar" : "Buscar manual"}</span>
                    </button>
                    {row.match ? (
                      <button
                        type="button"
                        className="danger"
                        title="Quitar de la importación"
                        aria-label="Quitar canción"
                        onClick={() => applyCandidate(row.index, null)}
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Inline Candidate Picker */}
                {pickingRowIdx === row.index ? (
                  <div className="pt-2.5 border-t border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] space-y-2">
                    <form
                      noValidate
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void searchCustomCandidate(row);
                      }}
                    >
                      <input
                        className="flex-1 rounded-lg px-3 py-1.5 text-xs bg-[color-mix(in_oklab,var(--color-ink)_45%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                        value={pickerQuery}
                        onChange={(e) => {
                          setPickerQuery(e.target.value);
                          if (pickerError) setPickerError(null);
                        }}
                        placeholder="Editar título - artista..."
                        aria-label="Buscar canción alternativa"
                      />
                      <button type="submit" className="solid-btn !min-h-9 text-xs" disabled={pickerBusy}>
                        {pickerBusy ? "…" : "Buscar"}
                      </button>
                    </form>
                    {pickerError ? (
                      <p className="form-error" role="alert">
                        {pickerError}
                      </p>
                    ) : null}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto">
                      {pickerResults.map((cand) => (
                        <div
                          key={cand.id}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <img
                              className="w-9 h-9 rounded object-cover shrink-0"
                              src={artwork(cand)}
                              alt={`Portada de ${cand.title} de ${cand.artist}`}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={onArtworkError}
                            />
                            <div className="min-w-0">
                              <strong className="block text-xs truncate">{cand.title}</strong>
                              <span className="block text-[11px] text-[var(--color-muted)] truncate">{cand.artist}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              className="icon-btn !w-7 !h-7"
                              onClick={() => void playTrack(cand, [cand])}
                              aria-label="Oír muestra"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              className="solid-btn !min-h-7 !px-2 text-[11px]"
                              onClick={() => applyCandidate(row.index, cand)}
                            >
                              Elegir
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
