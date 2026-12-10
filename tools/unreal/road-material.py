"""Native surface functions used during the Unreal map import."""

ROAD = r"""
float across = Layout.x * 11.0;
float distance = Layout.y * 24.0;
float edge = min(across, 11.0 - across);
float track = min(abs(across - 2.05), abs(across - 5.75));
float width = max(fwidth(across), 0.018);
float paint = 1.0 - smoothstep(0.063, 0.063 + width, abs(across - 3.9));
float lane = abs(frac(distance / 9.0) - 0.2) * 9.0;
float dash = 1.0 - smoothstep(1.72, 1.72 + max(fwidth(distance), 0.06), lane);
float yellow = 1.0 - smoothstep(0.071, 0.071 + width, abs(across - 0.27));
float outer = 1.0 - smoothstep(0.071, 0.071 + width, abs(across - 7.68));
float shoulder = 1.0 - smoothstep(0.071, 0.071 + width, abs(across - 10.62));
float tyre = 1.0 - smoothstep(0.22, 0.72, abs(track - 0.70));
float dust = 1.0 - smoothstep(0.08, 0.63, edge);
float3 asphalt = Surface * lerp(1.03, 0.76, tyre);
asphalt = lerp(asphalt, asphalt * 1.40 + float3(0.018, 0.013, 0.008), dust * 0.53);
return lerp(lerp(asphalt, float3(0.76, 0.49, 0.046), max(yellow, outer) * 0.93),
            float3(0.68, 0.67, 0.63), max(paint * dash, shoulder) * 0.92);
"""

DECK = r"""
// The road mesh encodes half width, line directions and lane count in vertex color.
float halfWidth = Data.r * 16.0;
float across = Layout.x;
float distance = Layout.y;
float edge = max(0.0, halfWidth - abs(across));
float lanes = max(1.0, round(Data.b * 8.0));
float laneWidth = max(1.0, (2.0 * halfWidth - 0.8) / lanes);
float stripe = abs(frac((across + halfWidth - 0.4) / laneWidth + 0.5) - 0.5) * laneWidth;
float width = max(fwidth(across), 0.018);
float paint = 1.0 - smoothstep(0.062, 0.062 + width, stripe);
float lane = abs(frac(distance / 9.0) - 0.2) * 9.0;
float dash = 1.0 - smoothstep(1.72, 1.72 + max(fwidth(distance), 0.06), lane);
float center = abs(abs(across) - 0.13);
float median = Data.g * (1.0 - smoothstep(0.053, 0.053 + width, center));
float yellow = max(median, 1.0 - smoothstep(0.068, 0.068 + width, abs(edge - 0.31)));
float white = paint * dash * step(1.5, lanes) * smoothstep(0.47, 0.7, edge);
white *= lerp(1.0, smoothstep(0.38, 0.58, abs(across)), Data.g);
float track = abs(stripe - laneWidth * 0.5);
float tyre = 1.0 - smoothstep(0.23, 0.63, abs(track - 0.69));
float seamDistance = abs(frac(distance / 30.0 + 0.5) - 0.5) * 30.0;
float joint = 1.0 - smoothstep(0.045, 0.045 + max(fwidth(distance), 0.018), seamDistance);
float3 asphalt = Surface * (1.0 - tyre * 0.23) * (1.0 - joint * 0.38);
asphalt += Surface * (1.0 - smoothstep(0.08, 0.53, edge)) * 0.36;
return lerp(lerp(asphalt, float3(0.75, 0.48, 0.047), yellow * 0.92),
            float3(0.69, 0.67, 0.62), white * 0.92);
"""

CONCRETE = r"""
float distance = Layout.y;
float grade = Layout.x;
float3 concrete = Surface * Data.rgb;
float formJoint = abs(frac(distance / 6.0 + 0.5) - 0.5) * 6.0;
float seam = 1.0 - smoothstep(0.021, 0.021 + max(fwidth(distance), 0.018), formJoint);
concrete *= 1.0 - seam * 0.26 * (1.0 - step(0.001, abs(grade))) * step(0.001, abs(distance));
float stripe = 0.5 + 0.5 * sin(6.2831853 * (distance * 0.64 + step(2.5, grade) * Height * 1.92));
float yellow = smoothstep(0.44, 0.56, stripe);
float3 coated = lerp(float3(0.028, 0.025, 0.021), float3(0.65, 0.40, 0.03), yellow);
return lerp(concrete, coated * lerp(0.82, 1.05, saturate(dot(Surface, float3(0.333, 0.333, 0.333)))), step(1.87, grade));
"""

SURFACES = {"NativeRoad": ROAD, "NativeDeck": DECK, "NativeConcrete": CONCRETE}
