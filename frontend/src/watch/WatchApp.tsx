import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './watch.css';
import { useAuth } from '../context/AuthContext';
import {
  initWatchPairing,
  pollWatchPairing,
  type WatchPairInitResponse,
} from '../api/authApi';
import {
  fetchCoolSpotRequests,
  fetchLiveUvIndex,
  fetchNearbyCoolSpotsCompact,
  fetchPlannedRoutes,
  searchIndiaPlaces,
  sendMappyTurn,
  submitCoolSpotRequest,
  updateSpotRequestStatus,
  type IndiaPlaceResult,
  type WatchMappyTurnResult,
} from '../api/plannerApi';
import { SUPPORTED_CITIES } from '../config/supportedCities';
import type {
  CoolSpot,
  CoolSpotLogoId,
  CoolSpotRequest,
} from '../types/coolSpot';
import type {
  Coordinates,
  PlanRouteResponse,
  RecommendationMode,
  RouteAlternative,
  WeatherData,
} from '../types/route';

type WatchTab = 'heat' | 'plan' | 'nav' | 'spots' | 'mappy';
type AuthPane = 'pair' | 'signin' | 'register';

interface WatchAppProps {
  onSwitchToDesktop: () => void;
}

interface PresetDest {
  id: string;
  label: string;
  coords: Coordinates;
}

interface QueuedSpotNomination {
  id: string;
  city: string;
  user_email: string;
  suggested_name: string;
  message: string;
  lat: number;
  lon: number;
  suggested_logo: CoolSpotLogoId;
}

const OFFLINE_SPOT_QUEUE_KEY = 'heatsafe_watch_spot_queue';
const DEFAULT_INDIA_ORIGIN: Coordinates = SUPPORTED_CITIES.india.defaultOrigin;

const DEST_PRESETS: PresetDest[] = [
  { id: 'rajwada', label: 'Rajwada Palace, Indore', coords: { lat: 22.7186, lon: 75.8557 } },
  { id: '56dukan', label: '56 Dukan, Indore', coords: { lat: 22.7244, lon: 75.8839 } },
  { id: 'sehore', label: 'Sehore Town (Rural MP)', coords: { lat: 23.2032, lon: 77.0844 } },
  { id: 'delhi_cp', label: 'Connaught Place, Delhi', coords: { lat: 28.6315, lon: 77.2167 } },
  { id: 'mumbai_marine', label: 'Marine Drive, Mumbai', coords: { lat: 18.9438, lon: 72.8235 } },
  { id: 'bengaluru_cubbon', label: 'Cubbon Park, Bengaluru', coords: { lat: 12.9763, lon: 77.5929 } },
];

function haversineMeters(a: Coordinates, b: Coordinates): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function minDistanceToPolylineMeters(pt: Coordinates, coords: [number, number][]): number {
  if (!coords || coords.length === 0) return Infinity;
  let best = Infinity;
  for (const [lon, lat] of coords) {
    const d = haversineMeters(pt, { lat, lon });
    if (d < best) best = d;
  }
  return best;
}

function spotCoords(spot: CoolSpot): Coordinates | null {
  if (typeof spot.lat === 'number' && typeof spot.lon === 'number') {
    return { lat: spot.lat, lon: spot.lon };
  }
  if (Array.isArray(spot.coords) && spot.coords.length >= 2) {
    return { lat: spot.coords[0], lon: spot.coords[1] };
  }
  if (spot.coords && !Array.isArray(spot.coords)) {
    return spot.coords;
  }
  return null;
}

function heatBadgeClass(score: number): string {
  if (score < 40) return 'watch-badge watch-badge-low';
  if (score < 70) return 'watch-badge watch-badge-mod';
  return 'watch-badge watch-badge-high';
}

function triggerHaptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported vibration API
  }
}

export function WatchApp({ onSwitchToDesktop }: WatchAppProps) {
  const {
    user,
    role,
    accessToken,
    isAuthenticated,
    isLoading,
    authError,
    clearAuthError,
    pendingOtpChallenge,
    clearPendingOtpChallenge,
    login,
    register,
    verifyOtp,
    resendOtp,
    completeExternalAuth,
    logout,
  } = useAuth();

  // Auth gate state
  const [authPane, setAuthPane] = useState<AuthPane>('pair');
  const [pairInfo, setPairInfo] = useState<WatchPairInitResponse | null>(null);
  const [pairStatusText, setPairStatusText] = useState<string>('Waiting for phone approval...');
  const [pairSecondsLeft, setPairSecondsLeft] = useState<number>(0);
  const [pairError, setPairError] = useState<string | null>(null);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Authenticated watch state
  const [tab, setTab] = useState<WatchTab>('heat');
  const [gps, setGps] = useState<Coordinates>(DEFAULT_INDIA_ORIGIN);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string>('GPS standby (All-India ready)');
  const [isVisible, setIsVisible] = useState<boolean>(
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );

  // Weather & telemetry state
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [uvIndex, setUvIndex] = useState<number | null>(null);

  // Planning & vector navigation state
  const [destLabel, setDestLabel] = useState<string>(DEST_PRESETS[0].label);
  const [destCoords, setDestCoords] = useState<Coordinates>(DEST_PRESETS[0].coords);
  const [placeQuery, setPlaceQuery] = useState<string>('');
  const [placeMatches, setPlaceMatches] = useState<IndiaPlaceResult[]>([]);
  const [placeSearchBusy, setPlaceSearchBusy] = useState<boolean>(false);
  const [mode, setMode] = useState<RecommendationMode>('heat_safe');
  const [planResult, setPlanResult] = useState<PlanRouteResponse | null>(null);
  const [activeRouteId, setActiveRouteId] = useState<string>('');
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [navActive, setNavActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [hapticNotice, setHapticNotice] = useState<string | null>(null);
  const lastAlertRef = useRef<{ offRouteAt: number; spotId: string }>({
    offRouteAt: 0,
    spotId: '',
  });

  // Cool spots & offline queue state
  const [nearbySpots, setNearbySpots] = useState<CoolSpot[]>([]);
  const [spotRequests, setSpotRequests] = useState<CoolSpotRequest[]>([]);
  const [spotsBusy, setSpotsBusy] = useState(false);
  const [spotMsg, setSpotMsg] = useState<string | null>(null);
  const [newSpotName, setNewSpotName] = useState('Shaded Water Point');
  const [newSpotLogo, setNewSpotLogo] = useState<CoolSpotLogoId>('tree_canopy');
  const [queuedSpots, setQueuedSpots] = useState<QueuedSpotNomination[]>(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_SPOT_QUEUE_KEY);
      return raw ? (JSON.parse(raw) as QueuedSpotNomination[]) : [];
    } catch {
      return [];
    }
  });

  // Mappy AI state
  const [mappyInput, setMappyInput] = useState('');
  const [mappyBusy, setMappyBusy] = useState(false);
  const [mappyMute, setMappyMute] = useState(false);
  const [mappyReply, setMappyReply] = useState<WatchMappyTurnResult | null>(null);
  const [isListening, setIsListening] = useState(false);

  const persistQueue = useCallback((next: QueuedSpotNomination[]) => {
    setQueuedSpots(next);
    try {
      localStorage.setItem(OFFLINE_SPOT_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  }, []);

  // Track visibility so background GPS & polling pause cleanly
  useEffect(() => {
    const onVis = () => setIsVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Start / refresh watch pairing code while unauthenticated on pair pane
  const startPairing = useCallback(async () => {
    setPairError(null);
    setPairStatusText('Requesting pairing code...');
    try {
      const init = await initWatchPairing();
      setPairInfo(init);
      setPairSecondsLeft(init.expires_in);
      setPairStatusText('Enter this code on your signed-in phone -> WATCH.');
    } catch (err: any) {
      setPairError(err?.message || 'Unable to contact pairing service.');
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated || isLoading || authPane !== 'pair' || pendingOtpChallenge) {
      return;
    }
    if (!pairInfo) {
      void startPairing();
    }
  }, [isAuthenticated, isLoading, authPane, pendingOtpChallenge, pairInfo, startPairing]);

  // Countdown tick for pairing expiry
  useEffect(() => {
    if (!pairInfo || pairSecondsLeft <= 0 || isAuthenticated) return;
    const timer = window.setInterval(() => {
      setPairSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairInfo, pairSecondsLeft, isAuthenticated]);

  // Poll watch pairing endpoint every ~3s until authorized
  useEffect(() => {
    if (isAuthenticated || authPane !== 'pair' || !pairInfo || pairSecondsLeft <= 0 || !isVisible) {
      return;
    }
    const intervalMs = Math.max(2500, (pairInfo.poll_interval_seconds || 3) * 1000);
    const poller = window.setInterval(async () => {
      try {
        const res = await pollWatchPairing(pairInfo.pair_code, pairInfo.device_secret);
        if (res.status === 'authorized') {
          triggerHaptic([80, 40, 120]);
          completeExternalAuth(res.user, res.tokens);
          setPairInfo(null);
        }
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg.toLowerCase().includes('expired')) {
          setPairSecondsLeft(0);
          setPairError('Pairing code expired. Tap New Code.');
        }
      }
    }, intervalMs);
    return () => window.clearInterval(poller);
  }, [isAuthenticated, authPane, pairInfo, pairSecondsLeft, isVisible, completeExternalAuth]);

  // Adaptive GPS refresh: 5s in active nav, 15s idle, paused when hidden
  const refreshGpsOnce = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('Geolocation unavailable — Indore default');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setGpsAccuracy(Math.round(pos.coords.accuracy));
        setGpsStatus(`GPS locked (+/-${Math.round(pos.coords.accuracy)}m)`);
      },
      () => {
        setGpsStatus('Default pin active (GPS permission denied)');
      },
      { enableHighAccuracy: navActive, timeout: 6000, maximumAge: navActive ? 3000 : 12000 }
    );
  }, [navActive]);

  useEffect(() => {
    if (!isAuthenticated || !isVisible) return;
    refreshGpsOnce();
    const intervalMs = navActive ? 5000 : 15000;
    const id = window.setInterval(refreshGpsOnce, intervalMs);
    return () => window.clearInterval(id);
  }, [isAuthenticated, isVisible, navActive, refreshGpsOnce]);

  // Fetch initial telemetry (temperature, humidity, wind, UV) when signed in
  const refreshTelemetry = useCallback(async () => {
    try {
      const [uv, meteoRes] = await Promise.all([
        fetchLiveUvIndex(gps.lat, gps.lon),
        fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${gps.lat}&longitude=${gps.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`
        ),
      ]);
      setUvIndex(uv);
      if (meteoRes.ok) {
        const data = await meteoRes.json();
        const cur = data?.current || {};
        setWeather({
          temperature_c: Number(cur.temperature_2m ?? 34),
          relative_humidity: Number(cur.relative_humidity_2m ?? 35),
          wind_speed_kmh: Number(cur.wind_speed_10m ?? 10),
          condition: Number(cur.temperature_2m ?? 34) >= 38 ? 'Extreme Heat' : 'Warm Sun',
        });
      }
    } catch {
      // ignore transient network failure on glance screen
    }
  }, [gps.lat, gps.lon]);

  useEffect(() => {
    if (isAuthenticated) {
      void refreshTelemetry();
    }
  }, [isAuthenticated, refreshTelemetry]);

  // Fetch compact nearby cool spots + user's requests (and admin queue)
  const loadSpots = useCallback(async () => {
    if (!isAuthenticated) return;
    setSpotsBusy(true);
    try {
      const [spots, reqs] = await Promise.all([
        fetchNearbyCoolSpotsCompact({
          city: 'india',
          lat: gps.lat,
          lon: gps.lon,
          radiusM: 25000,
          limit: 8,
        }),
        fetchCoolSpotRequests(accessToken || undefined, role),
      ]);
      setNearbySpots(spots);
      setSpotRequests(reqs);
    } catch (err: any) {
      setSpotMsg(err?.message || 'Unable to load cool spots.');
    } finally {
      setSpotsBusy(false);
    }
  }, [isAuthenticated, gps.lat, gps.lon, accessToken, role]);

  useEffect(() => {
    if (isAuthenticated && (tab === 'spots' || tab === 'nav')) {
      void loadSpots();
    }
  }, [isAuthenticated, tab, loadSpots]);

  // Active selected route helper
  const activeRoute: RouteAlternative | null = useMemo(() => {
    if (!planResult || planResult.routes.length === 0) return null;
    const matched = planResult.routes.find((r) => r.route_id === activeRouteId);
    if (matched) return matched;
    const recId = planResult.recommendations?.[mode] || planResult.recommended_route;
    return planResult.routes.find((r) => r.route_id === recId) || planResult.routes[0];
  }, [planResult, activeRouteId, mode]);

  // Check haptic triggers during active vector navigation
  useEffect(() => {
    if (!navActive || !activeRoute) return;
    const coords = activeRoute.geometry?.coordinates || [];
    const distOffM = minDistanceToPolylineMeters(gps, coords);
    const now = Date.now();
    if (distOffM > 65 && now - lastAlertRef.current.offRouteAt > 20000) {
      lastAlertRef.current.offRouteAt = now;
      triggerHaptic([180, 70, 180]);
      setHapticNotice(`Off route by ${Math.round(distOffM)}m — bear back toward green path.`);
      return;
    }

    for (const spot of nearbySpots) {
      const sc = spotCoords(spot);
      if (!sc) continue;
      const d = haversineMeters(gps, sc);
      if (d <= 150 && lastAlertRef.current.spotId !== spot.id) {
        lastAlertRef.current.spotId = spot.id;
        triggerHaptic([80, 50, 80]);
        setHapticNotice(`Cool Refuge nearby (${Math.round(d)}m): ${spot.name}`);
        break;
      }
    }
  }, [navActive, activeRoute, gps, nearbySpots]);

  // Plan compact route handler
  const handlePlanRoute = useCallback(
    async (targetCoords = destCoords, targetMode = mode) => {
      setPlanBusy(true);
      setPlanError(null);
      try {
        const res = await fetchPlannedRoutes({
          city: 'india',
          originLat: gps.lat,
          originLon: gps.lon,
          destLat: targetCoords.lat,
          destLon: targetCoords.lon,
          compact: true,
        });
        setPlanResult(res);
        setWeather(res.weather);
        const recId = res.recommendations?.[targetMode] || res.recommended_route || res.routes[0]?.route_id;
        setActiveRouteId(recId || '');
        setStepIndex(0);
        triggerHaptic(70);
      } catch (err: any) {
        setPlanError(err?.message || 'Route calculation failed.');
      } finally {
        setPlanBusy(false);
      }
    },
    [destCoords, mode, gps.lat, gps.lon]
  );

  // Sync queued offline nominations
  const flushOfflineQueue = useCallback(async () => {
    if (!accessToken || queuedSpots.length === 0) return;
    const remaining: QueuedSpotNomination[] = [];
    for (const item of queuedSpots) {
      try {
        await submitCoolSpotRequest(
          {
            city: item.city,
            user_email: item.user_email,
            suggested_name: item.suggested_name,
            message: item.message,
            lat: item.lat,
            lon: item.lon,
            suggested_logo: item.suggested_logo,
            spot_image_url: '',
          },
          accessToken
        );
      } catch {
        remaining.push(item);
      }
    }
    persistQueue(remaining);
    if (remaining.length < queuedSpots.length) {
      setSpotMsg('Synced offline Cool Spot nominations.');
      void loadSpots();
    }
  }, [accessToken, queuedSpots, persistQueue, loadSpots]);

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushOfflineQueue]);

  // 1-Tap Nominate Cool Spot Here
  const handleNominateHere = async () => {
    if (!user?.email) return;
    const payload = {
      city: 'india',
      user_email: user.email,
      suggested_name: newSpotName.trim() || 'Watch Shaded Spot',
      message: `Marked from Watch Mode near ${gps.lat.toFixed(4)}, ${gps.lon.toFixed(4)}`,
      lat: gps.lat,
      lon: gps.lon,
      suggested_logo: newSpotLogo,
      spot_image_url: '',
    };
    setSpotsBusy(true);
    setSpotMsg(null);
    try {
      await submitCoolSpotRequest(payload, accessToken || undefined);
      triggerHaptic([60, 40, 60]);
      setSpotMsg('Spot sent to Admin verification queue!');
      void loadSpots();
    } catch {
      const queued: QueuedSpotNomination = {
        id: `q_${Date.now()}`,
        ...payload,
      };
      persistQueue([...queuedSpots, queued]);
      setSpotMsg('Offline or busy — saved to Watch Retry Queue.');
    } finally {
      setSpotsBusy(false);
    }
  };

  // Admin review handler
  const handleAdminReview = async (requestId: string, decision: 'APPROVED' | 'REJECTED') => {
    if (!accessToken) return;
    setSpotsBusy(true);
    try {
      await updateSpotRequestStatus(requestId, decision, accessToken);
      triggerHaptic(50);
      setSpotMsg(`Submission ${decision.toLowerCase()}.`);
      await loadSpots();
    } catch (err: any) {
      setSpotMsg(err?.message || 'Admin update failed.');
    } finally {
      setSpotsBusy(false);
    }
  };

  // Mappy compact conversation handler
  const runMappyPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    setMappyBusy(true);
    try {
      const result = await sendMappyTurn({
        message: clean,
        city: 'india',
        location: { latitude: gps.lat, longitude: gps.lon },
        accessToken: accessToken || undefined,
        compact: true,
      });
      setMappyReply(result);
      if (result.plan && Array.isArray(result.plan.routes) && result.plan.routes.length > 0) {
        setPlanResult(result.plan);
        setActiveRouteId(result.plan.recommended_route || result.plan.routes[0].route_id);
      }
      if (!mappyMute && result.spoken_summary && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(result.spoken_summary);
        utt.rate = 1.05;
        window.speechSynthesis.speak(utt);
      }
      triggerHaptic(60);
    } catch (err: any) {
      setMappyReply({
        status: 'error',
        reply: err?.message || 'Mappy could not reach the assistant endpoint.',
        spoken_summary: 'Mappy is temporarily unavailable.',
        provider: 'offline',
      });
    } finally {
      setMappyBusy(false);
    }
  };

  // Push-to-talk speech recognition on watch
  const handlePushToTalk = () => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      void runMappyPrompt(mappyInput || 'Find coolest route and nearest water');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setIsListening(true);
    rec.onresult = (event: any) => {
      const spoken = event?.results?.[0]?.[0]?.transcript || '';
      setIsListening(false);
      if (spoken) {
        setMappyInput(spoken);
        void runMappyPrompt(spoken);
      }
    };
    rec.onerror = () => setIsListening(false);
    rec.onend = () => setIsListening(false);
    rec.start();
  };

  // SVG vector projection for NAV tab
  const vectorProjection = useMemo(() => {
    const coords = activeRoute?.geometry?.coordinates || [];
    const allPts: { lat: number; lon: number }[] = [
      ...coords.map(([lon, lat]) => ({ lat, lon })),
      gps,
      destCoords,
    ];
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const p of allPts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    const latSpan = Math.max(0.002, maxLat - minLat);
    const lonSpan = Math.max(0.002, maxLon - minLon);
    const project = (pt: { lat: number; lon: number }) => {
      const x = 18 + ((pt.lon - minLon) / lonSpan) * 184;
      const y = 132 - ((pt.lat - minLat) / latSpan) * 114;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    };
    const pathD = coords
      .map(([lon, lat], i) => {
        const p = project({ lat, lon });
        return `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`;
      })
      .join(' ');
    const userPt = project(gps);
    const destPt = project(destCoords);
    const spotPts = nearbySpots
      .map((s) => {
        const c = spotCoords(s);
        if (!c) return null;
        return { id: s.id, name: s.name, ...project(c) };
      })
      .filter((x): x is { id: string; name: string; x: number; y: number } => Boolean(x));

    return { pathD, userPt, destPt, spotPts };
  }, [activeRoute, gps, destCoords, nearbySpots]);

  // Direct email/OTP submit handlers
  const handleDirectSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    clearAuthError();
    try {
      await login(emailInput.trim(), passwordInput);
    } catch {
      // handled in AuthContext authError
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDirectRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    clearAuthError();
    try {
      await register(emailInput.trim(), passwordInput);
    } catch {
      // handled in AuthContext authError
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOtpChallenge) return;
    setAuthBusy(true);
    try {
      await verifyOtp(
        pendingOtpChallenge.email || emailInput.trim(),
        otpInput.trim(),
        pendingOtpChallenge.challenge_token
      );
    } catch {
      // error stored in authError
    } finally {
      setAuthBusy(false);
    }
  };

  // Computed heat score estimate when weather is present
  const glanceHeatScore = useMemo(() => {
    if (activeRoute) return Math.round(activeRoute.heat_score);
    if (!weather) return 48;
    const base = (weather.temperature_c - 22) * 2.8 + weather.relative_humidity * 0.25 + (uvIndex ?? 5) * 1.4;
    return Math.max(15, Math.min(99, Math.round(base)));
  }, [activeRoute, weather, uvIndex]);

  // Render Unauthenticated Watch Gate
  if (isLoading) {
    return (
      <div className="watch-shell">
        <div className="watch-frame">
          <div className="watch-card watch-card-center">
            <span className="watch-brand">HEATSAFE WATCH</span>
            <p className="watch-subtext">Restoring wearable session...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <div className="watch-shell">
        <div className="watch-frame">
          <div className="watch-topbar">
            <span className="watch-brand">HEATSAFE WATCH</span>
            <button type="button" className="watch-pill-btn" style={{ flex: '0 0 auto', minHeight: '26px', padding: '2px 8px' }} onClick={onSwitchToDesktop}>
              PC
            </button>
          </div>

          {pendingOtpChallenge ? (
            <form className="watch-card watch-card-center" onSubmit={handleOtpSubmit}>
              <span className="watch-label">6-DIGIT EMAIL OTP</span>
              <p className="watch-subtext">Code sent to {pendingOtpChallenge.email || emailInput}</p>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="watch-input"
                style={{ textAlign: 'center', fontSize: '18px', letterSpacing: '0.2em' }}
                placeholder="000000"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/[^0-9]/g, ''))}
              />
              {authError && <div className="watch-error">{authError}</div>}
              <button type="submit" className="watch-btn watch-btn-primary" disabled={authBusy || otpInput.length !== 6}>
                {authBusy ? 'VERIFYING...' : 'VERIFY CODE'}
              </button>
              <div className="watch-grid-2">
                <button
                  type="button"
                  className="watch-btn"
                  onClick={() =>
                    void resendOtp(
                      pendingOtpChallenge.email || emailInput.trim(),
                      pendingOtpChallenge.challenge_token
                    )
                  }
                >
                  RESEND
                </button>
                <button type="button" className="watch-btn" onClick={clearPendingOtpChallenge}>
                  BACK
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="watch-nav-pills">
                <button
                  type="button"
                  className={`watch-pill-btn ${authPane === 'pair' ? 'active' : ''}`}
                  onClick={() => setAuthPane('pair')}
                >
                  PAIR PHONE
                </button>
                <button
                  type="button"
                  className={`watch-pill-btn ${authPane === 'signin' ? 'active' : ''}`}
                  onClick={() => setAuthPane('signin')}
                >
                  SIGN IN
                </button>
                <button
                  type="button"
                  className={`watch-pill-btn ${authPane === 'register' ? 'active' : ''}`}
                  onClick={() => setAuthPane('register')}
                >
                  JOIN
                </button>
              </div>

              {authPane === 'pair' && (
                <div className="watch-card watch-card-center">
                  <svg width="56" height="24" viewBox="0 0 56 24" aria-hidden="true">
                    <rect x="2" y="4" width="16" height="16" rx="4" fill="none" stroke="#4ade80" strokeWidth="1.8" />
                    <path d="M22 12 H34" stroke="#ccd5ae" strokeWidth="1.5" strokeDasharray="3 2" />
                    <rect x="38" y="2" width="14" height="20" rx="3" fill="none" stroke="#fefae0" strokeWidth="1.8" />
                  </svg>
                  <span className="watch-label">WATCH PAIRING CODE</span>
                  <div className="watch-code-box">
                    {pairInfo ? pairInfo.formatted_code : '--- ---'}
                  </div>
                  <p className="watch-subtext">
                    {pairSecondsLeft > 0
                      ? `${pairStatusText} (${pairSecondsLeft}s)`
                      : pairStatusText}
                  </p>
                  {pairError && <div className="watch-error">{pairError}</div>}
                  <button type="button" className="watch-btn" onClick={() => void startPairing()}>
                    NEW CODE
                  </button>
                </div>
              )}

              {authPane === 'signin' && (
                <form className="watch-card" onSubmit={handleDirectSignIn}>
                  <span className="watch-label">WATCH SIGN IN</span>
                  <input
                    type="email"
                    className="watch-input"
                    placeholder="Email address"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    required
                  />
                  <input
                    type="password"
                    className="watch-input"
                    placeholder="Password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    required
                  />
                  {authError && <div className="watch-error">{authError}</div>}
                  <button type="submit" className="watch-btn watch-btn-primary" disabled={authBusy}>
                    {authBusy ? 'SIGNING IN...' : 'SIGN IN + 2FA'}
                  </button>
                </form>
              )}

              {authPane === 'register' && (
                <form className="watch-card" onSubmit={handleDirectRegister}>
                  <span className="watch-label">NEW WATCH ACCOUNT</span>
                  <input
                    type="email"
                    className="watch-input"
                    placeholder="Gmail / Email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    required
                  />
                  <input
                    type="password"
                    className="watch-input"
                    placeholder="Password (8+ chars)"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    required
                  />
                  {authError && <div className="watch-error">{authError}</div>}
                  <button type="submit" className="watch-btn watch-btn-primary" disabled={authBusy}>
                    {authBusy ? 'CREATING...' : 'CREATE ACCOUNT'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  const nextTurn =
    activeRoute?.turn_steps && activeRoute.turn_steps.length > 0
      ? activeRoute.turn_steps[Math.min(stepIndex, activeRoute.turn_steps.length - 1)]
      : null;

  return (
    <div className="watch-shell">
      <div className="watch-frame">
        {/* Top bar */}
        <div className="watch-topbar">
          <span className="watch-brand">
            HEATSAFE · {role === 'admin' ? 'ADMIN' : 'WALKER'}
          </span>
          <button
            type="button"
            className="watch-pill-btn"
            style={{ flex: '0 0 auto', minHeight: '24px', padding: '2px 8px', fontSize: '10px' }}
            onClick={onSwitchToDesktop}
            title="Switch to Full Desktop UI"
          >
            FULL UI
          </button>
        </div>

        {/* Navigation pills */}
        <div className="watch-nav-pills" role="tablist" aria-label="Watch sections">
          {(['heat', 'plan', 'nav', 'spots', 'mappy'] as WatchTab[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`watch-pill-btn ${tab === t ? 'active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t.toUpperCase()}
            </button>
          ))}
        </div>

        {/* 1. HEAT TELEMETRY GLANCE */}
        {tab === 'heat' && (
          <div className="watch-card watch-card-center">
            <span className="watch-label">ALL-INDIA THERMAL GLANCE</span>
            <div className="watch-hero-metric">
              {weather ? `${Math.round(weather.temperature_c)}°C` : '--°C'}
            </div>
            <span className={heatBadgeClass(glanceHeatScore)}>
              HEAT {glanceHeatScore}/100 · UV {uvIndex !== null ? uvIndex.toFixed(1) : '--'}
            </span>
            <div className="watch-grid-2">
              <div className="watch-list-item">
                <span className="watch-label">HUMIDITY</span>
                <strong>{weather ? `${Math.round(weather.relative_humidity)}%` : '--'}</strong>
              </div>
              <div className="watch-list-item">
                <span className="watch-label">WIND</span>
                <strong>{weather ? `${Math.round(weather.wind_speed_kmh)} km/h` : '--'}</strong>
              </div>
            </div>
            <p className="watch-subtext">{gpsStatus}</p>
            <button
              type="button"
              className="watch-btn watch-btn-primary"
              onClick={() => {
                setTab('plan');
                void handlePlanRoute();
              }}
            >
              PLAN COOL ROUTE
            </button>
            <div className="watch-grid-2">
              <button
                type="button"
                className="watch-btn"
                onClick={() => {
                  refreshGpsOnce();
                  void refreshTelemetry();
                }}
              >
                REFRESH
              </button>
              <button type="button" className="watch-btn watch-btn-danger" onClick={() => void logout()}>
                SIGN OUT
              </button>
            </div>
          </div>
        )}

        {/* 2. ROUTE PLANNER */}
        {tab === 'plan' && (
          <div className="watch-card">
            <span className="watch-label">SEARCH VILLAGE / PLACE (INDIA)</span>
            <div style={{ display: 'flex', gap: '5px' }}>
              <input
                type="text"
                className="watch-input"
                placeholder="Town, village, landmark..."
                value={placeQuery}
                onChange={(e) => setPlaceQuery(e.target.value)}
              />
              <button
                type="button"
                className="watch-btn"
                style={{ width: 'auto', minWidth: '52px', minHeight: '36px' }}
                disabled={placeSearchBusy || placeQuery.trim().length < 2}
                onClick={async () => {
                  setPlaceSearchBusy(true);
                  try {
                    const hits = await searchIndiaPlaces(placeQuery);
                    setPlaceMatches(hits.slice(0, 3));
                  } finally {
                    setPlaceSearchBusy(false);
                  }
                }}
              >
                {placeSearchBusy ? '...' : 'GO'}
              </button>
            </div>
            {placeMatches.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {placeMatches.map((m, idx) => (
                  <button
                    key={`${m.lat}-${m.lon}-${idx}`}
                    type="button"
                    className="watch-list-item"
                    onClick={() => {
                      setDestLabel(m.name);
                      setDestCoords({ lat: m.lat, lon: m.lon });
                      setPlaceMatches([]);
                    }}
                  >
                    <strong style={{ fontSize: '11px' }}>{m.name}</strong>
                    <span className="watch-subtext">{m.display_name}</span>
                  </button>
                ))}
              </div>
            )}

            <span className="watch-label">DESTINATION PRESETS / SELECTED</span>
            <select
              aria-label="Destination preset"
              className="watch-input"
              value={DEST_PRESETS.some((p) => p.label === destLabel) ? destLabel : '__custom__'}
              onChange={(e) => {
                const chosen = DEST_PRESETS.find((p) => p.label === e.target.value);
                if (chosen) {
                  setDestLabel(chosen.label);
                  setDestCoords(chosen.coords);
                }
              }}
            >
              {!DEST_PRESETS.some((p) => p.label === destLabel) && (
                <option value="__custom__">{destLabel}</option>
              )}
              {DEST_PRESETS.map((p) => (
                <option key={p.id} value={p.label}>
                  {p.label}
                </option>
              ))}
            </select>

            <span className="watch-label">PRIORITY MODE</span>
            <div className="watch-grid-3">
              {(['heat_safe', 'balanced', 'fast'] as RecommendationMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`watch-pill-btn ${mode === m ? 'active' : ''}`}
                  onClick={() => {
                    setMode(m);
                    if (planResult) {
                      const recId = planResult.recommendations?.[m];
                      if (recId) setActiveRouteId(recId);
                    }
                  }}
                >
                  {m === 'heat_safe' ? 'COOL' : m === 'balanced' ? 'BAL' : 'FAST'}
                </button>
              ))}
            </div>

            {planError && <div className="watch-error">{planError}</div>}

            <button
              type="button"
              className="watch-btn watch-btn-primary"
              disabled={planBusy}
              onClick={() => void handlePlanRoute()}
            >
              {planBusy ? 'ROUTING...' : 'FIND SAFE ROUTE'}
            </button>

            {activeRoute && (
              <div className="watch-list-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{activeRoute.duration_min} min · {activeRoute.distance_km} km</strong>
                  <span className={heatBadgeClass(activeRoute.heat_score)}>
                    {Math.round(activeRoute.heat_score)}
                  </span>
                </div>
                <span className="watch-subtext">
                  {activeRoute.heat_category} · {activeRoute.geometry.coordinates.length} pts
                </span>
                <button
                  type="button"
                  className="watch-btn watch-btn-primary"
                  style={{ marginTop: '4px' }}
                  onClick={() => {
                    setNavActive(true);
                    setTab('nav');
                  }}
                >
                  START VECTOR NAV
                </button>
              </div>
            )}
          </div>
        )}

        {/* 3. TILE-FREE SVG VECTOR NAVIGATION */}
        {tab === 'nav' && (
          <div className="watch-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="watch-label">
                {navActive ? `LIVE NAV (5s)` : 'VECTOR PREVIEW'}
              </span>
              {gpsAccuracy !== null && <span className="watch-subtext">+/-{gpsAccuracy}m</span>}
            </div>

            {activeRoute ? (
              <>
                <svg className="watch-svg-map" viewBox="0 0 220 150" role="img" aria-label="Vector route map">
                  {vectorProjection.pathD && (
                    <path
                      d={vectorProjection.pathD}
                      fill="none"
                      stroke="#4ade80"
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {vectorProjection.spotPts.map((sp) => (
                    <circle key={sp.id} cx={sp.x} cy={sp.y} r="3.5" fill="#38bdf8" />
                  ))}
                  <circle
                    cx={vectorProjection.destPt.x}
                    cy={vectorProjection.destPt.y}
                    r="5.5"
                    fill="#facc15"
                  />
                  <circle
                    cx={vectorProjection.userPt.x}
                    cy={vectorProjection.userPt.y}
                    r="6"
                    fill="#ffffff"
                    stroke="#22c55e"
                    strokeWidth="2.5"
                  />
                </svg>

                <div className="watch-list-item">
                  <span className="watch-label">NEXT TURN CUE</span>
                  <strong>
                    {nextTurn
                      ? `Head ${nextTurn.bearing} · ${nextTurn.distance_m}m`
                      : `Toward ${destLabel} · ${activeRoute.distance_km} km`}
                  </strong>
                  <span className="watch-subtext">
                    {activeRoute.duration_min} min · Heat {Math.round(activeRoute.heat_score)}/100
                  </span>
                </div>

                {hapticNotice && <div className="watch-ok">{hapticNotice}</div>}

                <div className="watch-grid-2">
                  <button
                    type="button"
                    className={`watch-btn ${navActive ? 'watch-btn-danger' : 'watch-btn-primary'}`}
                    onClick={() => {
                      setHapticNotice(null);
                      setNavActive((prev) => !prev);
                    }}
                  >
                    {navActive ? 'PAUSE NAV' : 'RESUME NAV'}
                  </button>
                  <button
                    type="button"
                    className="watch-btn"
                    onClick={() => {
                      const steps = activeRoute.turn_steps || [];
                      if (steps.length > 0) {
                        const nextIdx = (stepIndex + 1) % steps.length;
                        setStepIndex(nextIdx);
                        setGps({ lat: steps[nextIdx].lat, lon: steps[nextIdx].lon });
                      } else {
                        setGps((prev) => ({ lat: prev.lat + 0.0005, lon: prev.lon + 0.0005 }));
                      }
                    }}
                  >
                    SIM STEP
                  </button>
                </div>
              </>
            ) : (
              <div className="watch-card watch-card-center">
                <p className="watch-subtext">No active route yet.</p>
                <button
                  type="button"
                  className="watch-btn watch-btn-primary"
                  onClick={() => {
                    setTab('plan');
                    void handlePlanRoute();
                  }}
                >
                  PLAN ROUTE NOW
                </button>
              </div>
            )}
          </div>
        )}

        {/* 4. COOL SPOTS + NOMINATE + MY REQUESTS + ADMIN TRIAGE */}
        {tab === 'spots' && (
          <div className="watch-card">
            <span className="watch-label">1-TAP NOMINATE AT GPS</span>
            <input
              type="text"
              className="watch-input"
              placeholder="Spot name (e.g. Neem Pyaau)"
              value={newSpotName}
              onChange={(e) => setNewSpotName(e.target.value)}
            />
            <div className="watch-grid-2">
              <select
                aria-label="Spot category"
                className="watch-input"
                value={newSpotLogo}
                onChange={(e) => setNewSpotLogo(e.target.value as CoolSpotLogoId)}
              >
                <option value="tree_canopy">Tree Canopy</option>
                <option value="water_station">Drinking Water</option>
                <option value="cooling_shelter">AC Shelter</option>
                <option value="mist_zone">Mist Zone</option>
              </select>
              <button
                type="button"
                className="watch-btn watch-btn-primary"
                disabled={spotsBusy}
                onClick={() => void handleNominateHere()}
              >
                MARK HERE
              </button>
            </div>

            {queuedSpots.length > 0 && (
              <button type="button" className="watch-btn" onClick={() => void flushOfflineQueue()}>
                SYNC QUEUED ({queuedSpots.length})
              </button>
            )}

            {spotMsg && <div className="watch-ok">{spotMsg}</div>}

            <span className="watch-label">NEAREST REFUGES ({nearbySpots.length})</span>
            {nearbySpots.slice(0, 5).map((spot) => {
              const sc = spotCoords(spot);
              return (
                <div key={spot.id} className="watch-list-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <strong style={{ fontSize: '12px' }}>{spot.name}</strong>
                    <span className="watch-subtext">
                      {typeof spot.distance_m === 'number' ? `${spot.distance_m}m` : ''}
                    </span>
                  </div>
                  <span className="watch-subtext">{spot.description}</span>
                  {sc && (
                    <button
                      type="button"
                      className="watch-btn watch-btn-primary"
                      style={{ minHeight: '30px', fontSize: '11px', marginTop: '3px' }}
                      onClick={() => {
                        setDestLabel(spot.name);
                        setDestCoords(sc);
                        setTab('nav');
                        setNavActive(true);
                        void handlePlanRoute(sc, 'heat_safe');
                      }}
                    >
                      ROUTE HERE
                    </button>
                  )}
                </div>
              );
            })}

            <span className="watch-label">
              {role === 'admin' ? `ADMIN QUEUE (${spotRequests.length})` : `MY REQUESTS (${spotRequests.length})`}
            </span>
            {spotRequests.slice(0, 5).map((req) => (
              <div key={req.request_id} className="watch-list-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '12px' }}>{req.suggested_name}</strong>
                  <span className="watch-subtext">{req.status.toUpperCase()}</span>
                </div>
                {role === 'admin' && req.status === 'pending' && (
                  <div className="watch-grid-2" style={{ marginTop: '4px' }}>
                    <button
                      type="button"
                      className="watch-btn watch-btn-primary"
                      style={{ minHeight: '30px', fontSize: '11px' }}
                      onClick={() => void handleAdminReview(req.request_id, 'APPROVED')}
                    >
                      VERIFY
                    </button>
                    <button
                      type="button"
                      className="watch-btn watch-btn-danger"
                      style={{ minHeight: '30px', fontSize: '11px' }}
                      onClick={() => void handleAdminReview(req.request_id, 'REJECTED')}
                    >
                      REJECT
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* 5. PUSH-TO-TALK MAPPY AI */}
        {tab === 'mappy' && (
          <div className="watch-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="watch-label">MAPPY AI WATCH</span>
              <button
                type="button"
                className="watch-pill-btn"
                style={{ flex: '0 0 auto', minHeight: '24px', padding: '2px 8px', fontSize: '10px' }}
                onClick={() => setMappyMute((prev) => !prev)}
              >
                {mappyMute ? 'MUTED' : 'VOICE ON'}
              </button>
            </div>

            <button
              type="button"
              className="watch-btn watch-btn-primary"
              disabled={mappyBusy}
              onClick={handlePushToTalk}
            >
              {isListening ? 'LISTENING...' : mappyBusy ? 'THINKING...' : 'HOLD / TAP TO SPEAK'}
            </button>

            <div className="watch-grid-3">
              <button
                type="button"
                className="watch-pill-btn"
                onClick={() => void runMappyPrompt('Find the coolest walk to 56 Dukan')}
              >
                56 DUKAN
              </button>
              <button
                type="button"
                className="watch-pill-btn"
                onClick={() => void runMappyPrompt('Nearest drinking water spot')}
              >
                WATER
              </button>
              <button
                type="button"
                className="watch-pill-btn"
                onClick={() => void runMappyPrompt('Current heat check')}
              >
                HEAT
              </button>
            </div>

            <form
              style={{ display: 'flex', gap: '6px' }}
              onSubmit={(e) => {
                e.preventDefault();
                void runMappyPrompt(mappyInput);
              }}
            >
              <input
                type="text"
                className="watch-input"
                placeholder="Ask Mappy..."
                value={mappyInput}
                onChange={(e) => setMappyInput(e.target.value)}
              />
              <button
                type="submit"
                className="watch-btn"
                style={{ width: 'auto', minWidth: '58px' }}
                disabled={mappyBusy}
              >
                ASK
              </button>
            </form>

            {mappyReply && (
              <div className="watch-list-item">
                <span className="watch-label">MAPPY ({mappyReply.provider || 'ai'})</span>
                <p className="watch-subtext" style={{ margin: 0, color: '#fefae0' }}>
                  {mappyReply.spoken_summary || mappyReply.reply}
                </p>
                {mappyReply.plan && mappyReply.plan.routes.length > 0 && (
                  <button
                    type="button"
                    className="watch-btn watch-btn-primary"
                    style={{ minHeight: '32px', marginTop: '4px' }}
                    onClick={() => {
                      setNavActive(true);
                      setTab('nav');
                    }}
                  >
                    OPEN ROUTE IN NAV
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default WatchApp;
