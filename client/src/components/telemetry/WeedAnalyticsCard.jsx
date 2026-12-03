import { Sprout, Target, ShieldCheck, Flame, PieChart, RotateCcw } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const CATEGORY_COLORS = [
  "bg-rose-500",
  "bg-amber-500",
  "bg-pink-500",
  "bg-orange-500",
  "bg-fuchsia-500",
];

export function WeedAnalyticsCard({
  virtualTelemetry = null,
  liveStreamStats = null,
  onResetAnalytics = null,
}) {
  const vStats = virtualTelemetry?.stats || {};
  const vPlants = virtualTelemetry?.plants || [];

  const streamWeeds = liveStreamStats?.weedsDetected || 0;
  const streamCrops = liveStreamStats?.cropsProtected || 0;
  const streamZones = liveStreamStats?.framesScanned || 0;

  // Combine Virtual Demo mission stats + live camera detection stream dynamically
  const weedsDetected = (vStats.weedsDetected || 0) + streamWeeds;
  const weedsEradicated = (vStats.weedsSprayed || 0) + streamWeeds;
  const cropsProtected = (vStats.cropsProtected || 0) + streamCrops;
  const totalZones = (vStats.zonesScanned || 0) + streamZones;

  // Herbicide calculation: broadcast baseline ~12 mL/zone vs precision spot-spray ~4.5 mL/weed
  const broadcastBaselineMl = Math.max(0, totalZones * 12);
  const usedMl = (vStats.herbicideMl || 0) + streamWeeds * 4.5;
  const savedMl = Math.max(0, broadcastBaselineMl - usedMl);
  const savedPct =
    broadcastBaselineMl > 0
      ? Math.max(0, Math.round((savedMl / broadcastBaselineMl) * 100))
      : 0;

  const eradicationRate =
    weedsDetected > 0 ? Math.min(100, Math.round((weedsEradicated / weedsDetected) * 100)) : 0;

  const totalPlacedCrops = vPlants.filter((p) => p.type === "crop").length;
  const cropSafePct =
    totalPlacedCrops > 0
      ? Math.min(100, Math.round((Math.min(cropsProtected, totalPlacedCrops) / totalPlacedCrops) * 100))
      : cropsProtected > 0
      ? 100
      : 0;

  const fieldEfficiency =
    weedsDetected + cropsProtected === 0
      ? null
      : Number(
          (
            (eradicationRate * 0.5 + (cropsProtected > 0 ? cropSafePct : 100) * 0.5)
          ).toFixed(1)
        );

  const savedLabel =
    savedMl >= 1000 ? `${(savedMl / 1000).toFixed(2)} L` : `${savedMl.toFixed(1)} mL`;

  const currentZoneWeeds = (virtualTelemetry?.lastDetections || []).filter(
    (d) => d.class === "weed"
  ).length;

  const statCards = [
    {
      label: "Weeds Detected",
      value: String(weedsDetected),
      change: currentZoneWeeds > 0 ? `+${currentZoneWeeds} active frame` : `${totalZones} scans`,
      color: "text-rose-400",
      icon: Target,
    },
    {
      label: "Eradicated (Sprayed)",
      value: String(weedsEradicated),
      change: weedsDetected > 0 ? `${eradicationRate}% Success` : "Awaiting run",
      color: "text-emerald-400",
      icon: Flame,
    },
    {
      label: "Crops Protected",
      value: String(cropsProtected),
      change: cropsProtected > 0 ? `${cropSafePct}% Safe` : `${totalPlacedCrops} on row`,
      color: "text-sky-400",
      icon: Sprout,
    },
    {
      label: "Herbicide Saved",
      value: savedLabel,
      change: totalZones > 0 ? `${savedPct}% Eco Mode` : "Spot-Spray Ready",
      color: "text-amber-400",
      icon: ShieldCheck,
    },
  ];

  // Aggregate live species distribution from detected stream + sprayed/mapped field weeds
  const categoryCounts = new Map();
  const streamMap = liveStreamStats?.speciesCounts || {};
  Object.entries(streamMap).forEach(([cat, count]) => {
    categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + count);
  });

  const fieldWeeds = vPlants.filter((p) => p.type === "weed");
  const sprayedFieldWeeds = fieldWeeds.filter((p) => p.status === "sprayed");
  const activeFieldList = sprayedFieldWeeds.length > 0 ? sprayedFieldWeeds : fieldWeeds;
  activeFieldList.forEach((p) => {
    const key = p.category || p.label || "Detected Weed";
    categoryCounts.set(key, (categoryCounts.get(key) || 0) + 1);
  });

  const totalSpeciesCount = Array.from(categoryCounts.values()).reduce((sum, n) => sum + n, 0);
  const species = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count], idx) => ({
      name,
      count,
      pct: totalSpeciesCount > 0 ? Math.round((count / totalSpeciesCount) * 100) : 0,
      color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
    }));

  const distributionTitle =
    streamWeeds > 0 || sprayedFieldWeeds.length > 0
      ? "Target Species Distribution (Live)"
      : "Target Species Distribution (Field Row)";

  return (
    <Card className="border-zinc-800 bg-zinc-950/80 h-full flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold text-zinc-100 flex items-center gap-2">
            <PieChart className="size-4 text-emerald-400" />
            <span>FIELD WEED ERADICATION ANALYTICS</span>
          </CardTitle>
          <div className="flex items-center gap-1.5">
            <Badge variant={fieldEfficiency !== null ? "success" : "outline"} className="text-[10px]">
              {fieldEfficiency !== null ? `EFFICIENCY: ${fieldEfficiency}%` : "LIVE STANDBY"}
            </Badge>
            {onResetAnalytics && (
              <Button
                variant="outline"
                size="icon-xs"
                onClick={onResetAnalytics}
                title="Reset live session analytics"
                className="border-zinc-800 text-zinc-400 hover:text-white"
              >
                <RotateCcw className="size-3" />
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-1 flex-1 flex flex-col justify-between">
        {/* Metric Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {statCards.map((s) => {
            const Icon = s.icon;
            return (
              <div key={s.label} className="p-2.5 rounded-lg bg-zinc-900/60 border border-zinc-800/60">
                <div className="flex items-center gap-1.5 text-zinc-400 text-xs mb-1">
                  <Icon className={`size-3.5 shrink-0 ${s.color}`} />
                  <span className="truncate">{s.label}</span>
                </div>
                <div className={`text-lg font-mono font-bold transition-all ${s.color}`}>
                  {s.value}
                </div>
                <div className="text-[10px] text-zinc-500 font-mono truncate">{s.change}</div>
              </div>
            );
          })}
        </div>

        {/* Dynamic Weed Species Breakdown */}
        <div className="space-y-2 pt-2 border-t border-zinc-800/60">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-300">{distributionTitle}</span>
            <span className="text-[10px] font-mono text-zinc-500">{totalSpeciesCount} total</span>
          </div>

          {species.length === 0 ? (
            <div className="text-[11px] font-mono text-zinc-500 py-3 text-center rounded bg-zinc-900/40 border border-zinc-800/50">
              No weed species logged yet — waiting for camera or Virtual Demo scan.
            </div>
          ) : (
            <div className="space-y-1.5">
              {species.map((sp) => (
                <div key={sp.name} className="text-xs">
                  <div className="flex justify-between text-zinc-400 text-[11px] mb-0.5">
                    <span className="truncate pr-2">{sp.name}</span>
                    <span className="font-mono text-zinc-200 shrink-0">
                      {sp.count} ({sp.pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${sp.color} rounded-full transition-all duration-500`}
                      style={{ width: `${sp.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
