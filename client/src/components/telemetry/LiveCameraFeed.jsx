import { useState, useEffect, useRef, useCallback } from "react";
import {
  Camera,
  Crosshair,
  Eye,
  Video,
  VideoOff,
  Play,
  Pause,
  Upload,
  Link2,
  Cpu,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PLANT_PALETTE, createPlantInstance } from "@/components/virtual/virtualFieldPresets";
import {
  DEFAULT_YOLO_SERVER_URL,
  checkYoloHealth,
  detectFrameWithYolo,
  renderZoneCameraSnapshot,
  annotateFallbackFrame,
} from "@/services/yoloApi";

export function LiveCameraFeed({
  streamUrl: initialStreamUrl = "",
  defaultActive = true,
  virtualTelemetry = null,
  onDetectionBatch = null,
}) {
  const [overlayOn, setOverlayOn] = useState(defaultActive);
  const [sourceMode, setSourceMode] = useState("auto"); // "auto" | "webcam" | "url"
  const [autoScanPaused, setAutoScanPaused] = useState(false);
  const [customStreamUrl, setCustomStreamUrl] = useState(initialStreamUrl);
  const [urlInput, setUrlInput] = useState(initialStreamUrl);
  const [showUrlBar, setShowUrlBar] = useState(false);

  const [yoloOnline, setYoloOnline] = useState(false);
  const [rawFrameUrl, setRawFrameUrl] = useState(null);
  const [annotatedFrameUrl, setAnnotatedFrameUrl] = useState(null);
  const [detections, setDetections] = useState([]);
  const [visionSource, setVisionSource] = useState("fallback"); // "yolo" | "fallback" | "webcam"
  const [latencyMs, setLatencyMs] = useState(null);
  const [fps, setFps] = useState(0);
  const [resolution, setResolution] = useState("512x512");
  const [scanZoneLabel, setScanZoneLabel] = useState("ROW A • AUTO SCAN");
  const [camError, setCamError] = useState(null);
  const [gpsText, setGpsText] = useState(null);

  const videoRef = useRef(null);
  const captureCanvasRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const imageCacheRef = useRef(new Map());
  const fileInputRef = useRef(null);
  const lastFrameTimeRef = useRef(0);
  const isBusyRef = useRef(false);

  // Stop active webcam tracks cleanly
  const stopWebcam = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Optional browser geolocation (falls back cleanly if not permitted)
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsText(
          `${pos.coords.latitude.toFixed(4)}° N, ${pos.coords.longitude.toFixed(4)}° E`
        );
      },
      () => {
        setGpsText(null);
      },
      { maximumAge: 60000, timeout: 3000 }
    );
  }, []);

  // Run one live Auto-Scan dataset frame when idle (not running Virtual Demo)
  const runAutoFieldFrame = useCallback(async () => {
    if (isBusyRef.current) return;
    isBusyRef.current = true;
    try {
      const batchCount = 1 + Math.floor(Math.random() * 3);
      const batchPlants = Array.from({ length: batchCount }, (_, i) => {
        const tpl = PLANT_PALETTE[Math.floor(Math.random() * PLANT_PALETTE.length)];
        return createPlantInstance(tpl, 10 + i * 7 + Math.random() * 4, Math.random() * 1.6 - 0.8);
      });

      const { dataUrl, placedTiles } = await renderZoneCameraSnapshot({
        plants: batchPlants,
        zoneStartCm: 0,
        zoneEndCm: 30,
        imageCache: imageCacheRef.current,
        visualMode: "dataset",
      });

      const rois = placedTiles.map((tile) => ({
        x1: Math.max(0, Math.round(tile.px - tile.patchSize / 2)),
        y1: Math.max(0, Math.round(tile.py - tile.patchSize / 2)),
        x2: Math.min(512, Math.round(tile.px + tile.patchSize / 2)),
        y2: Math.min(512, Math.round(tile.py + tile.patchSize / 2)),
        cx: Math.round(tile.px),
        cy: Math.round(tile.py),
        patch_size: Math.round(tile.patchSize),
        crop_image: tile.cropImage || null,
      }));

      const health = await checkYoloHealth(DEFAULT_YOLO_SERVER_URL);
      setYoloOnline(Boolean(health.online));

      let nextAnnotated = dataUrl;
      let nextDetections = [];
      let used = "fallback";
      let lat = 18;

      if (health.online) {
        try {
          const res = await detectFrameWithYolo(DEFAULT_YOLO_SERVER_URL, dataUrl, 0.25, rois);
          nextAnnotated = res.annotated_image || dataUrl;
          nextDetections = (res.detections || []).map((d) => {
            const tile = placedTiles.find(
              (t) => Math.hypot(d.center_x - t.px, d.center_y - t.py) <= Math.max(t.patchSize, 96)
            );
            return {
              ...d,
              label: tile?.plant?.label || (d.class === "weed" ? "Detected Weed" : "Crop Plant"),
              category: tile?.plant?.category || (d.class === "weed" ? "Detected Weed" : "Crop"),
            };
          });
          used = "yolo";
          lat = res.latency_ms ?? 45;
        } catch {
          used = "fallback";
        }
      }

      if (used !== "yolo") {
        const fb = await annotateFallbackFrame(dataUrl, batchPlants, 0, 30, placedTiles);
        nextAnnotated = fb.annotated_image;
        nextDetections = fb.detections.map((d) => {
          const p = batchPlants.find((item) => item.id === d.plantId);
          return {
            ...d,
            label: p?.label || (d.class === "weed" ? "Detected Weed" : "Crop Plant"),
            category: p?.category || "Field Weed",
          };
        });
        lat = Math.round(14 + Math.random() * 14);
      }

      const now = performance.now();
      const prevTime = lastFrameTimeRef.current || now - 2500;
      const elapsedSec = Math.max(0.1, (now - prevTime) / 1000);
      lastFrameTimeRef.current = now;

      setRawFrameUrl(dataUrl);
      setAnnotatedFrameUrl(nextAnnotated);
      setDetections(nextDetections);
      setVisionSource(used);
      setLatencyMs(lat);
      setResolution("512x512");
      setFps(Number(Math.min(30, 1 / Math.min(elapsedSec, 1)).toFixed(1)));
      setScanZoneLabel(
        used === "yolo" ? "LIVE YOLOv8 best.pt • FIELD SCAN" : "SIM VISION • FIELD SCAN"
      );

      onDetectionBatch?.({
        detections: nextDetections,
        plants: batchPlants,
        source: used,
        latencyMs: lat,
      });
    } finally {
      isBusyRef.current = false;
    }
  }, [onDetectionBatch]);

  // Periodic Auto Scan when in "auto" mode and Virtual Demo is not actively running
  useEffect(() => {
    if (sourceMode !== "auto" || autoScanPaused || virtualTelemetry?.isRunning) return;

    // Trigger initial frame if nothing shown yet
    if (!annotatedFrameUrl) {
      runAutoFieldFrame();
    }

    const timer = setInterval(() => {
      if (!virtualTelemetry?.isRunning) {
        runAutoFieldFrame();
      }
    }, 2600);

    return () => clearInterval(timer);
  }, [sourceMode, autoScanPaused, virtualTelemetry?.isRunning, annotatedFrameUrl, runAutoFieldFrame]);

  // Real Browser Webcam + YOLOv8 Inference loop
  useEffect(() => {
    if (sourceMode !== "webcam") {
      stopWebcam();
      return;
    }

    let cancelled = false;
    let frameTimer = null;

    const startCam = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        await Promise.resolve();
        if (!cancelled) setCamError("Browser camera API unavailable in this context.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        setCamError(null);
        mediaStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setScanZoneLabel("LIVE DEVICE CAMERA • YOLOv8");

        frameTimer = setInterval(async () => {
          if (cancelled || isBusyRef.current || !videoRef.current) return;
          const video = videoRef.current;
          if (!video.videoWidth || !video.videoHeight) return;

          isBusyRef.current = true;
          try {
            const canvas = captureCanvasRef.current || document.createElement("canvas");
            captureCanvasRef.current = canvas;
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

            setResolution(`${canvas.width}x${canvas.height}`);
            const jpeg = canvas.toDataURL("image/jpeg", 0.8);

            const t0 = performance.now();
            const health = await checkYoloHealth(DEFAULT_YOLO_SERVER_URL);
            setYoloOnline(Boolean(health.online));
            if (health.online) {
              const res = await detectFrameWithYolo(DEFAULT_YOLO_SERVER_URL, jpeg, 0.25);
              const dt = performance.now() - t0;
              setDetections(res.detections || []);
              setLatencyMs(res.latency_ms ?? Math.round(dt));
              setVisionSource("yolo");
              setFps(Number((1000 / Math.max(dt, 40)).toFixed(1)));
              onDetectionBatch?.({
                detections: res.detections || [],
                plants: [],
                source: "yolo",
                latencyMs: res.latency_ms ?? dt,
              });
            }
          } catch {
            // Keep video smoothly streaming on transient frame errors
          } finally {
            isBusyRef.current = false;
          }
        }, 550);
      } catch (err) {
        setCamError(err?.message || "Camera permission denied.");
      }
    };

    startCam();
    return () => {
      cancelled = true;
      if (frameTimer) clearInterval(frameTimer);
      stopWebcam();
    };
  }, [sourceMode, stopWebcam, onDetectionBatch]);

  // Upload any external real image to test right inside AI Vision Stream
  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== "string") return;
      setSourceMode("auto");
      setAutoScanPaused(true);
      setRawFrameUrl(dataUrl);

      const health = await checkYoloHealth(DEFAULT_YOLO_SERVER_URL);
      setYoloOnline(Boolean(health.online));
      if (health.online) {
        try {
          const res = await detectFrameWithYolo(DEFAULT_YOLO_SERVER_URL, dataUrl, 0.25);
          setAnnotatedFrameUrl(res.annotated_image || dataUrl);
          setDetections(res.detections || []);
          setVisionSource("yolo");
          setLatencyMs(res.latency_ms ?? null);
          setResolution(`${res.image_width || 512}x${res.image_height || 512}`);
          setScanZoneLabel(`UPLOAD: ${file.name}`);
          onDetectionBatch?.({
            detections: res.detections || [],
            plants: [],
            source: "yolo",
            latencyMs: res.latency_ms ?? 0,
          });
          return;
        } catch {
          // Fall back to showing image unannotated if server call errored
        }
      }
      setAnnotatedFrameUrl(dataUrl);
      setDetections([]);
      setVisionSource("fallback");
      setScanZoneLabel(`OFFLINE PREVIEW: ${file.name}`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const isMirroringVirtual =
    sourceMode === "auto" &&
    Boolean(virtualTelemetry?.cameraFrameUrl) &&
    (Boolean(virtualTelemetry?.isRunning) || !annotatedFrameUrl);

  const effectiveRawFrame = isMirroringVirtual
    ? virtualTelemetry.rawFrameUrl || virtualTelemetry.cameraFrameUrl
    : rawFrameUrl;
  const effectiveAnnotatedFrame = isMirroringVirtual
    ? virtualTelemetry.cameraFrameUrl
    : annotatedFrameUrl;
  const effectiveDetections = isMirroringVirtual
    ? virtualTelemetry.lastDetections || []
    : detections;
  const effectiveSource = isMirroringVirtual
    ? virtualTelemetry.visionSource || "yolo"
    : visionSource;
  const effectiveLatency = isMirroringVirtual
    ? virtualTelemetry.lastLatencyMs ?? null
    : latencyMs;
  const effectiveYoloOnline = isMirroringVirtual
    ? Boolean(virtualTelemetry.yoloHealth?.online)
    : yoloOnline;
  const effectiveFps =
    isMirroringVirtual && virtualTelemetry.lastLatencyMs
      ? Number(Math.min(30, 1000 / Math.max(33, virtualTelemetry.lastLatencyMs)).toFixed(1))
      : fps;
  const effectiveZoneLabel =
    isMirroringVirtual && virtualTelemetry.activeZone
      ? `VIRTUAL ZONE ${virtualTelemetry.activeZone.startCm}-${virtualTelemetry.activeZone.endCm} cm`
      : scanZoneLabel;

  const weedCount = effectiveDetections.filter((d) => d.class === "weed").length;
  const activeFrame = overlayOn
    ? effectiveAnnotatedFrame || effectiveRawFrame
    : effectiveRawFrame || effectiveAnnotatedFrame;
  const displayedCoords = virtualTelemetry?.isRunning
    ? `ROW: ${Number(virtualTelemetry.nozzleCm || 0).toFixed(1)} cm | N20 X: ${Math.round(
        (virtualTelemetry.nozzleX || 0) * 100
      )}%`
    : gpsText
    ? `GPS: ${gpsText} | ${effectiveZoneLabel}`
    : effectiveZoneLabel;

  return (
    <Card className="border-zinc-800 bg-zinc-950/80 overflow-hidden h-full flex flex-col">
      <CardHeader className="pb-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold text-zinc-100 flex items-center gap-2">
            <Camera className="size-4 text-emerald-400" />
            <span>AI WEED VISION STREAM</span>
          </CardTitle>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={effectiveSource === "yolo" || effectiveYoloOnline ? "success" : "outline"}
              className="text-[10px]"
            >
              {effectiveYoloOnline || effectiveSource === "yolo"
                ? "LIVE YOLOv8 best.pt"
                : "SIM VISION FALLBACK"}
            </Badge>

            <Button
              variant="outline"
              size="xs"
              onClick={() => setOverlayOn((v) => !v)}
              className={`border-zinc-800 ${overlayOn ? "text-emerald-300" : "text-zinc-400"}`}
            >
              <Eye className="size-3 mr-1" />
              {overlayOn ? "Overlay ON" : "Overlay OFF"}
            </Button>
          </div>
        </div>

        {/* Dynamic Source Switcher Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
          <div className="flex items-center gap-1 bg-zinc-900/90 border border-zinc-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => {
                setSourceMode("auto");
                setCamError(null);
              }}
              className={`px-2 py-0.5 rounded transition-colors ${
                sourceMode === "auto"
                  ? "bg-emerald-500 text-zinc-950 font-bold"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Auto Field
            </button>
            <button
              type="button"
              onClick={() => setSourceMode("webcam")}
              className={`flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                sourceMode === "webcam"
                  ? "bg-emerald-500 text-zinc-950 font-bold"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              {sourceMode === "webcam" ? <Video className="size-3" /> : <VideoOff className="size-3" />}
              <span>Webcam</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowUrlBar((v) => !v);
                if (customStreamUrl) setSourceMode("url");
              }}
              className={`flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                sourceMode === "url"
                  ? "bg-emerald-500 text-zinc-950 font-bold"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Link2 className="size-3" />
              <span>Cam URL</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {sourceMode === "auto" && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setAutoScanPaused((p) => !p)}
                className="border-zinc-800 text-zinc-300 h-6"
              >
                {autoScanPaused ? <Play className="size-3 mr-1" /> : <Pause className="size-3 mr-1" />}
                <span>{autoScanPaused ? "Resume" : "Pause"}</span>
              </Button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />
            <Button
              variant="outline"
              size="xs"
              onClick={() => fileInputRef.current?.click()}
              className="border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 h-6"
            >
              <Upload className="size-3 mr-1" />
              <span>Scan Photo</span>
            </Button>
          </div>
        </div>

        {showUrlBar && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setCustomStreamUrl(urlInput.trim());
              if (urlInput.trim()) setSourceMode("url");
            }}
            className="flex items-center gap-1.5 text-[11px] font-mono"
          >
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://192.168.1.50:81/stream"
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200 focus:outline-none focus:border-emerald-500"
            />
            <Button type="submit" size="xs" className="bg-emerald-500 text-zinc-950 font-bold">
              Connect
            </Button>
          </form>
        )}
      </CardHeader>

      <CardContent className="p-0 flex-1 flex flex-col">
        <div className="relative aspect-video w-full bg-zinc-900 flex items-center justify-center overflow-hidden border-t border-zinc-800 flex-1">
          {sourceMode === "url" && customStreamUrl ? (
            <img
              src={customStreamUrl}
              alt="IP Camera Stream"
              className="w-full h-full object-contain"
              onError={() => setCamError("Could not load camera URL stream.")}
            />
          ) : sourceMode === "webcam" ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-contain bg-black"
              />
              {overlayOn &&
                effectiveDetections.map((det, idx) => {
                  const [wStr, hStr] = resolution.split("x");
                  const fw = Number(wStr) || 640;
                  const fh = Number(hStr) || 480;
                  const leftPct = Math.max(0, ((det.x1 || 0) / fw) * 100);
                  const topPct = Math.max(0, ((det.y1 || 0) / fh) * 100);
                  const widthPct = Math.max(4, (((det.x2 - det.x1) || 40) / fw) * 100);
                  const heightPct = Math.max(4, (((det.y2 - det.y1) || 40) / fh) * 100);
                  const isWeed = det.class === "weed";
                  return (
                    <div
                      key={`${det.class}-${idx}`}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                      }}
                      className={`absolute rounded border-2 pointer-events-none ${
                        isWeed
                          ? "border-rose-500 bg-rose-500/10"
                          : "border-emerald-500 bg-emerald-500/10"
                      }`}
                    >
                      <span
                        className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold text-white whitespace-nowrap ${
                          isWeed ? "bg-rose-600" : "bg-emerald-600"
                        }`}
                      >
                        {det.class.toUpperCase()} ({Math.round((det.confidence || 0) * 100)}%)
                      </span>
                    </div>
                  );
                })}
            </>
          ) : activeFrame ? (
            <img
              src={activeFrame}
              alt="Live AI Vision Feed"
              className="w-full h-full object-contain bg-zinc-950"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-zinc-500 font-mono text-xs">
              <Crosshair className="size-10 text-emerald-500/40 animate-pulse" />
              <span>Initializing dynamic AI camera stream...</span>
            </div>
          )}

          {camError && (
            <div className="absolute inset-0 bg-zinc-950/90 flex items-center justify-center p-4 text-center text-xs font-mono text-rose-400">
              {camError}
            </div>
          )}

          {/* Top-Right Dynamic Telemetry Badges */}
          <div className="absolute top-2 right-2 flex flex-col gap-1 items-end pointer-events-none">
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-950/85 border border-zinc-700 text-zinc-200 flex items-center gap-1">
              <Cpu className="size-3 text-emerald-400" />
              <span>
                {effectiveFps > 0 ? `${effectiveFps} FPS` : "LIVE"} | {resolution}
                {effectiveLatency !== null ? ` | ${Math.round(effectiveLatency)}ms` : ""}
              </span>
            </span>

            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded border font-bold ${
                weedCount > 0
                  ? "bg-rose-500/20 border-rose-500/50 text-rose-300"
                  : "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
              }`}
            >
              {weedCount} {weedCount === 1 ? "WEED" : "WEEDS"} IN RANGE
            </span>
          </div>

          {/* Bottom Dynamic Status Coordinates */}
          <div className="absolute bottom-2 left-2 text-[10px] font-mono text-emerald-300 bg-zinc-950/85 border border-zinc-800 px-2 py-0.5 rounded pointer-events-none max-w-[92%] truncate">
            {displayedCoords}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
