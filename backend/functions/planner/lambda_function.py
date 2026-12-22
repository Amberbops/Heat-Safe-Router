import json
import os
import urllib.parse
import urllib.request
import urllib.error
import math
import uuid
from decimal import Decimal
from datetime import datetime, timezone
import boto3  # pyright: ignore[reportMissingImports]

# ============================================================
# Configuration & Environment Variables
# ============================================================
AWS_REGION = os.environ.get("AWS_REGION", "us-east-1")
HEIGIT_API_KEY = os.environ.get("HEIGIT_API_KEY", "")
DYNAMODB_TABLE_NAME = os.environ.get("DYNAMODB_TABLE_NAME", "HeatSafe_RoutePlans")

dynamodb = boto3.resource("dynamodb", region_name=AWS_REGION)
route_plans_table = dynamodb.Table(DYNAMODB_TABLE_NAME)

WEATHER_URL = os.environ.get("WEATHER_API_URL", "https://api.open-meteo.com/v1/forecast")
ROUTING_URL = "https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson"
HIKING_ROUTING_URL = "https://api.heigit.org/openrouteservice/v2/directions/foot-hiking/geojson"

# ============================================================
# Type & JSON Serialization Helpers
# ============================================================
def decimal_to_float(obj):
    if isinstance(obj, list):
        return [decimal_to_float(i) for i in obj]
    elif isinstance(obj, dict):
        return {k: decimal_to_float(v) for k, v in obj.items()}
    elif isinstance(obj, Decimal):
        return float(obj) if obj % 1 != 0 else int(obj)
    return obj

def convert_to_dynamodb(value):
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, int):
        return value
    if isinstance(value, bool):
        return value
    if isinstance(value, dict):
        return {key: convert_to_dynamodb(val) for key, val in value.items()}
    if isinstance(value, list):
        return [convert_to_dynamodb(item) for item in value]
    return value

# ============================================================
# HTTP Response Helpers
# ============================================================
CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Amz-Date,X-Api-Key",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
}

def api_response(status_code, body):
    return {
        "statusCode": status_code,
        "headers": CORS_HEADERS,
        "body": json.dumps(decimal_to_float(body)),
    }

def api_error(status_code, code, message):
    return api_response(status_code, {
        "status": "error", "code": code, "message": message,
        "error": {"code": code, "message": message},
    })

# ============================================================
# Utility & Math Helpers
# ============================================================
def clamp(value, minimum=0.0, maximum=100.0):
    return max(minimum, min(maximum, value))


def _simplify_coords(coords, max_points=45):
    if not isinstance(coords, list) or len(coords) <= 2:
        return [
            [round(float(pt[0]), 5), round(float(pt[1]), 5)]
            for pt in (coords or [])
            if isinstance(pt, (list, tuple)) and len(pt) >= 2
        ]
    n = len(coords)
    if n <= max_points:
        indices = range(n)
    else:
        step = (n - 1) / float(max_points - 1)
        indices = sorted({round(i * step) for i in range(max_points - 1)} | {0, n - 1})
    return [
        [round(float(coords[i][0]), 5), round(float(coords[i][1]), 5)]
        for i in indices
        if isinstance(coords[i], (list, tuple)) and len(coords[i]) >= 2
    ]


def _bearing_label(lon1, lat1, lon2, lat2):
    dlon = math.radians(lon2 - lon1)
    y = math.sin(dlon) * math.cos(math.radians(lat2))
    x = (
        math.cos(math.radians(lat1)) * math.sin(math.radians(lat2))
        - math.sin(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.cos(dlon)
    )
    deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
    return dirs[int((deg + 22.5) // 45) % 8]


def _compact_turn_steps(coords):
    pts = _simplify_coords(coords, max_points=10)
    steps = []
    for idx in range(len(pts) - 1):
        lon1, lat1 = pts[idx]
        lon2, lat2 = pts[idx + 1]
        dist_m = int(round(haversine_km([lon1, lat1], [lon2, lat2]) * 1000.0))
        if dist_m > 0:
            steps.append({
                "lat": lat1,
                "lon": lon1,
                "distance_m": dist_m,
                "bearing": _bearing_label(lon1, lat1, lon2, lat2),
            })
    return steps

def haversine_km(point_a, point_b):
    lon1, lat1 = map(float, point_a[:2])
    lon2, lat2 = map(float, point_b[:2])
    lat_delta = math.radians(lat2 - lat1)
    lon_delta = math.radians(lon2 - lon1)
    a = (math.sin(lat_delta / 2) ** 2
         + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2))
         * math.sin(lon_delta / 2) ** 2)
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(a)))

INDIA_BOUNDS = {
    "min_lat": 6.5,
    "max_lat": 37.6,
    "min_lon": 68.1,
    "max_lon": 97.4,
}
MAX_PEDESTRIAN_DISTANCE_KM = 100.0
RURAL_SNAP_RADIUS_M = 2000

SUPPORTED_CITIES = {
    "india": {
        "id": "india", "name": "All India (Urban & Rural)",
        "center": [22.9734, 78.6569],
        "radius_km": 3500.0,
    },
    "indore": {
        "id": "indore", "name": "Indore",
        "center": [22.7196, 75.8577],
        "radius_km": 3500.0,
    },
    "bhopal": {"id": "bhopal", "name": "Bhopal", "center": [23.2599, 77.4126], "radius_km": 3500.0},
    "delhi": {"id": "delhi", "name": "Delhi NCR", "center": [28.6139, 77.2090], "radius_km": 3500.0},
    "mumbai": {"id": "mumbai", "name": "Mumbai", "center": [19.0760, 72.8777], "radius_km": 3500.0},
    "bengaluru": {"id": "bengaluru", "name": "Bengaluru", "center": [12.9716, 77.5946], "radius_km": 3500.0},
    "chennai": {"id": "chennai", "name": "Chennai", "center": [13.0827, 80.2707], "radius_km": 3500.0},
    "kolkata": {"id": "kolkata", "name": "Kolkata", "center": [22.5726, 88.3639], "radius_km": 3500.0},
    "hyderabad": {"id": "hyderabad", "name": "Hyderabad", "center": [17.3850, 78.4867], "radius_km": 3500.0},
    "jaipur": {"id": "jaipur", "name": "Jaipur", "center": [26.9124, 75.7873], "radius_km": 3500.0},
    "pune": {"id": "pune", "name": "Pune", "center": [18.5204, 73.8567], "radius_km": 3500.0},
    "ahmedabad": {"id": "ahmedabad", "name": "Ahmedabad", "center": [23.0225, 72.5714], "radius_km": 3500.0},
}


def location_in_india(latitude, longitude):
    return (
        INDIA_BOUNDS["min_lat"] <= latitude <= INDIA_BOUNDS["max_lat"]
        and INDIA_BOUNDS["min_lon"] <= longitude <= INDIA_BOUNDS["max_lon"]
    )


def location_supported(latitude, longitude, city=None):
    return location_in_india(latitude, longitude)

def get_json(url, headers=None):
    request = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.loads(response.read().decode("utf-8"))

def post_json(url, payload, headers=None):
    body = json.dumps(payload).encode("utf-8")
    request_headers = {
        "Content-Type": "application/json",
        "Accept": "application/geo+json, application/json",
    }
    if headers:
        request_headers.update(headers)
    request = urllib.request.Request(url, data=body, headers=request_headers, method="POST")
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.loads(response.read().decode("utf-8"))

# ============================================================
# DynamoDB Storage & Route Plan Persistence
# ============================================================
def persist_route_plan(
    request_id, created_at, origin_lat, origin_lon, destination_lat, destination_lon,
    weather, routes, recommendations, recommended_route, model
):
    stored_routes = []
    for route in routes:
        heat = route.get("heat", {})
        normalized = route.get("normalized", {})
        mode_scores = route.get("mode_scores", {})
        stored_routes.append({
            "route_id": route.get("route_id"),
            "distance_km": route.get("distance_km"),
            "duration_min": route.get("duration_min"),
            "heat_score": heat.get("heat_score"),
            "heat_category": heat.get("category"),
            "weather_heat": heat.get("weather_heat"),
            "environmental_exposure": heat.get("environmental_exposure"),
            "segment_count": len(heat.get("segments", [])),
            "components": heat.get("components", {}),
            "normalized": normalized,
            "mode_scores": mode_scores,
        })
    item = {
        "request_id": request_id,
        "created_at": created_at,
        "origin": {"latitude": origin_lat, "longitude": origin_lon},
        "destination": {"latitude": destination_lat, "longitude": destination_lon},
        "weather": weather,
        "route_count": len(routes),
        "routes": stored_routes,
        "recommendations": recommendations,
        "recommended_route": recommended_route,
        "model": model,
    }
    dynamodb_item = convert_to_dynamodb(item)
    route_plans_table.put_item(Item=dynamodb_item)

# ============================================================
# Weather & Heat Calculation Models
# ============================================================
def get_weather(latitude, longitude):
    params = urllib.parse.urlencode({
        "latitude": latitude,
        "longitude": longitude,
        "current": "temperature_2m,relative_humidity_2m,wind_speed_10m",
        "timezone": "auto",
    })
    data = get_json(f"{WEATHER_URL}?{params}")
    current = data["current"]
    return {
        "temperature_c": current["temperature_2m"],
        "humidity_percent": current["relative_humidity_2m"],
        "wind_speed_kmh": current["wind_speed_10m"],
        "timezone": data.get("timezone"),
    }

def temperature_score(temp):
    return clamp(((temp - 25.0) / 15.0) * 100.0)

def humidity_score(humidity):
    return clamp(((humidity - 30.0) / 50.0) * 100.0)

def wind_score(wind):
    return clamp(((20.0 - wind) / 20.0) * 100.0)

def duration_score(duration):
    return clamp(((duration - 10.0) / 30.0) * 100.0)

def calculate_weather_heat(temperature, humidity, wind, duration):
    components = {
        "temperature": round(temperature_score(temperature), 1),
        "humidity": round(humidity_score(humidity), 1),
        "wind": round(wind_score(wind), 1),
        "duration": round(duration_score(duration), 1),
    }
    weights = {"temperature": 0.50, "humidity": 0.15, "wind": 0.10, "duration": 0.25}
    score = (
        components["temperature"] * weights["temperature"]
        + components["humidity"] * weights["humidity"]
        + components["wind"] * weights["wind"]
        + components["duration"] * weights["duration"]
    )
    return round(clamp(score), 1), components, weights

SURFACE_EXPOSURE = {0: 50, 1: 75, 2: 45, 3: 90, 4: 85, 6: 70, 7: 40, 8: 55, 10: 50, 11: 40, 12: 35, 13: 30, 14: 75, 15: 45, 17: 20, 18: 25}
WAYTYPE_EXPOSURE = {0: 50, 1: 90, 2: 80, 3: 65, 4: 40, 5: 45, 6: 45, 7: 35, 8: 50, 9: 60, 10: 75}

def get_surface_exposure(surface_id):
    return SURFACE_EXPOSURE.get(int(surface_id), 50)

def get_waytype_exposure(waytype_id):
    return WAYTYPE_EXPOSURE.get(int(waytype_id), 50)

def build_lookup(values):
    result = []
    for item in values or []:
        if len(item) < 3:
            continue
        result.append({"start": int(item[0]), "end": int(item[1]), "value": int(item[2])})
    return result

def value_for_waypoint(index, lookup, default=0):
    for item in lookup:
        if item["start"] <= index < item["end"]:
            return item["value"]
    return default

def segment_route(route):
    geometry = route["geometry"]["coordinates"]
    extras = route.get("properties", {}).get("extras", {})
    surface_data = extras.get("surface", {}).get("values", [])
    waytype_data = extras.get("waytype", {}).get("values", []) or extras.get("waytypes", {}).get("values", [])
    surface_lookup = build_lookup(surface_data)
    waytype_lookup = build_lookup(waytype_data)
    segments = []
    for i in range(len(geometry) - 1):
        start_point = geometry[i]
        end_point = geometry[i + 1]
        distance_km = haversine_km(start_point, end_point)
        surface_id = value_for_waypoint(i, surface_lookup, 0)
        waytype_id = value_for_waypoint(i, waytype_lookup, 0)
        surface_exposure = get_surface_exposure(surface_id)
        waytype_exposure = get_waytype_exposure(waytype_id)
        environmental_exposure = surface_exposure * 0.60 + waytype_exposure * 0.40
        segments.append({
            "start_point": {"longitude": round(start_point[0], 6), "latitude": round(start_point[1], 6)},
            "end_point": {"longitude": round(end_point[0], 6), "latitude": round(end_point[1], 6)},
            "distance_km": round(distance_km, 4),
            "surface_id": surface_id,
            "surface_exposure": surface_exposure,
            "waytype_id": waytype_id,
            "waytype_exposure": waytype_exposure,
            "environmental_exposure": round(environmental_exposure, 1),
        })
    return segments

def calculate_route_heat(route, weather):
    distance_km = route["properties"]["summary"]["distance"] / 1000.0
    duration_min = route["properties"]["summary"]["duration"] / 60.0
    weather_heat, components, weights = calculate_weather_heat(
        weather["temperature_c"], weather["humidity_percent"], weather["wind_speed_kmh"], duration_min
    )
    segments = segment_route(route)
    if segments:
        total_distance = sum(s["distance_km"] for s in segments)
        environmental_exposure = (sum(s["environmental_exposure"] * s["distance_km"] for s in segments) / total_distance) if total_distance > 0 else 50
    else:
        environmental_exposure = 50
    final_heat = round(clamp(weather_heat * 0.80 + environmental_exposure * 0.20), 1)
    if final_heat <= 25:
        category = "Low"
    elif final_heat <= 50:
        category = "Moderate"
    elif final_heat <= 75:
        category = "High"
    else:
        category = "Very High"
    return {
        "heat_score": final_heat, "category": category, "weather_heat": weather_heat,
        "environmental_exposure": round(environmental_exposure, 1), "components": components, "weights": weights, "segments": segments,
    }

ROUTE_MODES = {
    "fast": {"time": 0.60, "distance": 0.20, "heat": 0.20},
    "balanced": {"time": 0.35, "distance": 0.25, "heat": 0.40},
    "heat-safe": {"time": 0.15, "distance": 0.15, "heat": 0.70},
}

def normalize(values):
    if not values:
        return []
    minimum = min(values)
    maximum = max(values)
    if maximum == minimum:
        return [0.0 for _ in values]
    return [(value - minimum) / (maximum - minimum) for value in values]

def rank_routes(routes):
    times = [r["duration_min"] for r in routes]
    distances = [r["distance_km"] for r in routes]
    heats = [r["heat"]["heat_score"] for r in routes]
    normalized_time = normalize(times)
    normalized_distance = normalize(distances)
    normalized_heat = normalize(heats)
    for index, route in enumerate(routes):
        route["normalized"] = {
            "time": round(normalized_time[index], 3),
            "distance": round(normalized_distance[index], 3),
            "heat": round(normalized_heat[index], 3),
        }
        for mode_name, weights in ROUTE_MODES.items():
            score = (
                normalized_time[index] * weights["time"]
                + normalized_distance[index] * weights["distance"]
                + normalized_heat[index] * weights["heat"]
            )
            route.setdefault("mode_scores", {})[mode_name] = round(score, 3)
    recommendations = {}
    for mode_name in ROUTE_MODES:
        best = min(routes, key=lambda r: r["mode_scores"][mode_name])
        recommendations[mode_name] = {
            "route_id": best["route_id"],
            "reason": f"Best {mode_name} option based on time, distance and estimated heat exposure.",
        }
    return recommendations

def resolve_routes_with_profile(origin_lat, origin_lon, destination_lat, destination_lon):
    """
    Resolve walkable or trail paths across urban and rural India using HeiGIT ORS.
    Checks PathExists via:
      1) foot-walking with up to 3 alternatives + 2 km rural road snap
      2) foot-walking single path + 2 km snap (rural single-corridor / >25 km walks)
      3) foot-hiking single path + 2 km snap (unpaved rural tracks, bund paths, trails)
    """
    headers = {"Authorization": HEIGIT_API_KEY}
    coords = [[origin_lon, origin_lat], [destination_lon, destination_lat]]
    attempts = [
        (
            "foot-walking",
            ROUTING_URL,
            {
                "coordinates": coords,
                "alternative_routes": {"target_count": 3, "share_factor": 0.8, "weight_factor": 1.5},
                "extra_info": ["surface", "waytype"],
                "radiuses": [RURAL_SNAP_RADIUS_M, RURAL_SNAP_RADIUS_M],
            },
        ),
        (
            "foot-walking",
            ROUTING_URL,
            {
                "coordinates": coords,
                "extra_info": ["surface", "waytype"],
                "radiuses": [RURAL_SNAP_RADIUS_M, RURAL_SNAP_RADIUS_M],
            },
        ),
        (
            "foot-hiking",
            HIKING_ROUTING_URL,
            {
                "coordinates": coords,
                "extra_info": ["surface", "waytype"],
                "radiuses": [RURAL_SNAP_RADIUS_M, RURAL_SNAP_RADIUS_M],
            },
        ),
    ]

    last_http_error = None
    for profile, url, payload in attempts:
        try:
            response = post_json(url, payload, headers)
            features = response.get("features") or []
            if features:
                return features, profile
        except urllib.error.HTTPError as err:
            last_http_error = err
            if err.code in (401, 403, 429):
                raise
            continue
        except urllib.error.URLError:
            continue

    if last_http_error is not None:
        return [], None
    return [], None


def get_routes(origin_lat, origin_lon, destination_lat, destination_lon):
    features, _ = resolve_routes_with_profile(
        origin_lat, origin_lon, destination_lat, destination_lon
    )
    return features

# ============================================================
# Main Lambda Handler
# ============================================================
def lambda_handler(event, context):
    request_context = event.get("requestContext", {})
    http_method = (
        request_context.get("http", {}).get("method")
        or event.get("httpMethod")
        or ""
    ).upper()
    path = event.get("path", "")

    # CORS Preflight
    if http_method == "OPTIONS":
        return api_response(204, {})

    # ========================================================
    # CORE ROUTING PLANNER ENDPOINT
    # ========================================================
    try:
        query = event.get("queryStringParameters") or {}
        body = {}
        if event.get("body"):
            try:
                body = json.loads(event["body"])
            except json.JSONDecodeError:
                return api_response(400, {"status": "error", "message": "Request body must contain valid JSON."})

        origin_lat_raw = body.get("originLat", query.get("originLat"))
        origin_lon_raw = body.get("originLon", query.get("originLon"))
        destination_lat_raw = body.get("destLat", query.get("destLat"))
        destination_lon_raw = body.get("destLon", query.get("destLon"))

        required_values = {
            "originLat": origin_lat_raw, "originLon": origin_lon_raw,
            "destLat": destination_lat_raw, "destLon": destination_lon_raw,
        }
        missing = [name for name, value in required_values.items() if value is None or value == ""]
        if missing:
            return api_response(400, {"status": "error", "message": "Missing required parameters.", "missing": missing})

        try:
            origin_lat = float(origin_lat_raw)
            origin_lon = float(origin_lon_raw)
            destination_lat = float(destination_lat_raw)
            destination_lon = float(destination_lon_raw)
        except (TypeError, ValueError):
            return api_response(400, {"status": "error", "message": "Coordinates must be valid numeric values."})

        coordinates = (origin_lat, origin_lon, destination_lat, destination_lon)
        if not all(math.isfinite(value) for value in coordinates):
            return api_error(400, "INVALID_COORDINATES", "Coordinates must be finite numbers.")

        if not (-90 <= origin_lat <= 90 and -180 <= origin_lon <= 180 and -90 <= destination_lat <= 90 and -180 <= destination_lon <= 180):
            return api_response(400, {"status": "error", "message": "Invalid coordinate range."})

        city_raw = body.get("city", query.get("city", "india"))
        city_id = str(city_raw or "india").strip().lower()
        compact_mode = str(body.get("compact", query.get("compact", ""))).strip().lower() in {"1", "true", "yes"}
        if city_id in ("all", "all-india"):
            city_id = "india"
        city = SUPPORTED_CITIES.get(city_id) or SUPPORTED_CITIES["india"]

        if not location_in_india(origin_lat, origin_lon):
            return api_error(422, "UNSUPPORTED_LOCATION", "Origin is outside the supported All-India coverage area.")
        if not location_in_india(destination_lat, destination_lon):
            return api_error(422, "UNSUPPORTED_LOCATION", "Destination is outside the supported All-India coverage area.")

        straight_km = haversine_km([origin_lon, origin_lat], [destination_lon, destination_lat])
        if straight_km < 0.01:
            return api_error(400, "POINTS_TOO_CLOSE", "Origin and destination must be at least 10 metres apart.")
        if straight_km > MAX_PEDESTRIAN_DISTANCE_KM:
            return api_error(
                422,
                "ROUTE_TOO_LONG",
                f"Distance ({round(straight_km, 1)} km) exceeds the 100 km pedestrian routing limit.",
            )

        request_id = f"req-{uuid.uuid4()}"
        created_at = datetime.now(timezone.utc).isoformat()

        weather = get_weather(origin_lat, origin_lon)
        route_features, routing_profile = resolve_routes_with_profile(
            origin_lat, origin_lon, destination_lat, destination_lon
        )
        if not route_features:
            return api_error(
                422,
                "NO_WALKING_ROUTE",
                "No walkable or trail path exists between these locations (PathExists = false).",
            )

        routes = []
        for index, feature in enumerate(route_features):
            summary = feature.get("properties", {}).get("summary", {})
            distance_km = summary.get("distance", 0) / 1000.0
            duration_min = summary.get("duration", 0) / 60.0
            routes.append({
                "route_id": f"route-{index + 1}",
                "distance_km": round(distance_km, 2),
                "duration_min": round(duration_min, 1),
                "geometry": feature.get("geometry"),
                "heat": calculate_route_heat(feature, weather),
            })

        recommendations = rank_routes(routes)
        heat_safe_route = next(r for r in routes if r["route_id"] == recommendations["heat-safe"]["route_id"])

        model = {
            "type": "deterministic", "version": "baseline-v1", "feature_schema": "1.0",
            "ml_enabled": False, "description": "Relative Heat Exposure Score",
            "weather_weights": {"temperature": 0.50, "humidity": 0.15, "wind": 0.10, "duration": 0.25},
            "environmental_proxy_weights": {"surface": 0.60, "waytype": 0.40},
            "final_heat_weights": {"weather": 0.80, "environmental_proxy": 0.20},
        }

        result = {
            "city": {"id": city["id"], "name": city["name"]},
            "coverage": "all-india",
            "path_exists": True,
            "routing_profile": routing_profile or "foot-walking",
            "status": "ok", "request_id": request_id,
            "origin": {"latitude": origin_lat, "longitude": origin_lon},
            "destination": {"latitude": destination_lat, "longitude": destination_lon},
            "weather": weather, "route_count": len(routes),
            "routes": routes, "recommendations": recommendations,
            "recommended_route": heat_safe_route["route_id"],
            "model": model, "storage": {"status": "pending", "table": DYNAMODB_TABLE_NAME},
        }

        try:
            persist_route_plan(
                request_id=request_id, created_at=created_at, origin_lat=origin_lat,
                origin_lon=origin_lon, destination_lat=destination_lat, destination_lon=destination_lon,
                weather=weather, routes=routes, recommendations=recommendations,
                recommended_route=heat_safe_route["route_id"], model=model
            )
            result["storage"]["status"] = "saved"
        except Exception as db_error:
            print("DynamoDB persistence failed:", str(db_error))
            return api_response(500, {
                "status": "error", "message": "Route planning succeeded, but saving the result to DynamoDB failed.",
                "request_id": request_id, "storage": {"status": "failed", "table": DYNAMODB_TABLE_NAME},
            })

        if compact_mode:
            compact_routes = []
            for r in routes:
                coords = (r.get("geometry") or {}).get("coordinates") or []
                heat = r.get("heat") or {}
                compact_routes.append({
                    "route_id": r["route_id"],
                    "distance_km": r["distance_km"],
                    "duration_min": r["duration_min"],
                    "geometry": {"type": "LineString", "coordinates": _simplify_coords(coords, max_points=45)},
                    "turn_steps": _compact_turn_steps(coords),
                    "heat": {
                        "heat_score": heat.get("heat_score", 0),
                        "category": heat.get("category", "Moderate"),
                        "weather_heat": heat.get("weather_heat", 0),
                        "environmental_exposure": heat.get("environmental_exposure", 0),
                    },
                    "mode_scores": r.get("mode_scores", {}),
                })
            result["routes"] = compact_routes
            result["compact"] = True
            result.pop("model", None)

        return api_response(200, result)

    except urllib.error.HTTPError as e:
        print("Routing/weather provider HTTP error:", e.code)
        return api_error(422, "NO_WALKING_ROUTE", "No walkable route was found; please choose nearby valid points.")
    except Exception as e:
        print("Planner error:", type(e).__name__, str(e))
        return api_error(500, "PLANNER_ERROR", "Unable to calculate routes right now.")