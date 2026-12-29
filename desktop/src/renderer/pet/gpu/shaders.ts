export const vertex = `#version 300 es
in vec2 position;
in vec2 texel;
in vec2 local;
in vec3 effects;
in vec4 tint;
in vec4 dash;
out vec2 uv;
out vec2 point;
flat out vec3 filters;
flat out vec4 ink;
flat out vec4 stroke;
void main() {
  gl_Position = vec4((position - 512.) * vec2(1., -1.) / 1024., 0., 1.);
  uv = texel;
  point = local;
  filters = effects;
  ink = tint;
  stroke = dash;
}`

export const fragment = `#version 300 es
precision highp float;
uniform sampler2D atlas;
uniform float maskThreshold;
uniform int stopCount;
uniform vec4 stops[8];
uniform vec4 coords;
uniform bool radial;
uniform bool repeating;
uniform int lightCount;
uniform vec4 lights[8];
uniform vec3 lightColors[8];
uniform vec3 core;
uniform vec4 wash;
in vec2 uv;
in vec2 point;
flat in vec3 filters;
flat in vec4 ink;
flat in vec4 stroke;
out vec4 pixel;

vec3 gradient() {
  vec2 p = point - coords.xy;
  float span = dot(coords.zw, coords.zw);
  if (span == 0.) return stops[stopCount - 1].rgb;
  float t = radial ? length(p) / coords.z : dot(p, coords.zw) / span;
  if (repeating) t = fract(t);
  vec4 prev = stops[0];
  if (t < prev.w) return prev.rgb;
  for (int i = 1; i < stopCount; i++) {
    vec4 next = stops[i];
    if (t < next.w) return mix(prev.rgb, next.rgb, (t - prev.w) / (next.w - prev.w));
    prev = next;
  }
  return prev.rgb;
}

// Recover the soft-light blend from the same grain applied to a mid-gray field.
vec3 grain(float reference) {
  vec3 color = core;
  for (int i = 0; i < lightCount; i++) {
    vec4 light = lights[i];
    float d = distance(point, light.xy) / light.z;
    color = mix(color, lightColors[i], light.w * clamp((1. - d) / .7, 0., 1.));
  }
  color = mix(color, wash.rgb, wash.a);
  float delta = reference - .5;
  if (delta < 0.) return color + (delta / .25) * color * (1. - color);
  vec3 curve = mix(sqrt(color), ((16. * color - 12.) * color + 4.) * color, lessThanEqual(color, vec3(.25)));
  return color + (delta / (sqrt(.5) - .5)) * (curve - color);
}

float dashCoverage(float path) {
  float on = stroke.y;
  float period = stroke.z;
  float distanceAlong = path * stroke.w + stroke.x;
  float phase = mod(distanceAlong + .5 * (period - on), period) - .5 * period;
  float width = max(fwidth(distanceAlong), .0001);
  return clamp((.5 * on - abs(phase)) / width + .5, 0., 1.);
}

void main() {
  vec4 c = texture(atlas, uv);
  if (c.a < maskThreshold) discard;
  float reference = c.r / max(c.a, .00001);
  if (stopCount > 0) c.rgb = gradient() * c.a;
  else if (lightCount >= 0) c.rgb = grain(reference) * c.a;
  else if (ink.a > 0.) c.rgb = ink.rgb * c.a;
  if (stroke.z > 0.) c *= dashCoverage(reference);
  float luma = dot(c.rgb, vec3(.213, .715, .072));
  c.rgb = clamp(mix(vec3(luma), c.rgb, filters.z) * filters.y, 0., c.a);
  pixel = c * filters.x;
}`
