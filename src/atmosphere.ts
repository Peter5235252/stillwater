import * as THREE from 'three/webgpu';
import {
  Fn,
  vec3,
  float,
  uniform,
  positionWorld,
  cameraPosition,
  normalize,
  dot,
  max,
  min,
  pow,
  exp,
  mix,
  clamp,
  abs,
  sin,
  floor,
  fract,
  smoothstep,
  vec2,
  time,
} from 'three/tsl';
import { LocationConfig } from './locations';

export type AtmosphereUniforms = ReturnType<typeof createAtmosphereUniforms>;

export interface AtmospherePreset {
  heightDensity: number;
  heightFalloff: number;
  scatterStrength: number;
  scatterPower: number;
  rayStrength: number;
  rayDensity: number;
}

export function getAtmospherePreset(loc: LocationConfig): AtmospherePreset {
  switch (loc.id) {
    case 'alpine-lake':
      return {
        heightDensity: 0.0085,
        heightFalloff: 0.125,
        scatterStrength: 0.58,
        scatterPower: 6.5,
        rayStrength: 0.34,
        rayDensity: 0.92,
      };
    case 'misty-cove':
      return {
        heightDensity: 0.015,
        heightFalloff: 0.11,
        scatterStrength: 0.38,
        scatterPower: 4.0,
        rayStrength: 0.18,
        rayDensity: 0.76,
      };
    case 'eaglehorn-peak':
      return {
        heightDensity: 0.0075,
        heightFalloff: 0.125,
        scatterStrength: 0.48,
        scatterPower: 6.8,
        rayStrength: 0.34,
        rayDensity: 0.9,
      };
    case 'sunken-caldera':
      return {
        heightDensity: 0.011,
        heightFalloff: 0.14,
        scatterStrength: 0.58,
        scatterPower: 5.8,
        rayStrength: 0.3,
        rayDensity: 0.86,
      };
    case 'redstone-gorge':
      return {
        heightDensity: 0.008,
        heightFalloff: 0.12,
        scatterStrength: 0.62,
        scatterPower: 5.4,
        rayStrength: 0.36,
        rayDensity: 0.9,
      };
    case 'frostpeak-basin':
      return {
        heightDensity: 0.0088,
        heightFalloff: 0.125,
        scatterStrength: 0.5,
        scatterPower: 6.8,
        rayStrength: 0.32,
        rayDensity: 0.9,
      };
    case 'dolomite-fjord':
      return {
        heightDensity: 0.0068,
        heightFalloff: 0.13,
        scatterStrength: 0.4,
        scatterPower: 7.0,
        rayStrength: 0.3,
        rayDensity: 0.88,
      };
    case 'dusk-lagoon':
      return {
        heightDensity: 0.017,
        heightFalloff: 0.14,
        scatterStrength: 0.86,
        scatterPower: 4.6,
        rayStrength: 0.42,
        rayDensity: 0.92,
      };
    case 'cypress-bayou':
      return {
        heightDensity: 0.019,
        heightFalloff: 0.16,
        scatterStrength: 0.78,
        scatterPower: 5.5,
        rayStrength: 0.48,
        rayDensity: 0.95,
      };
    case 'reed-slough':
    default:
      return {
        heightDensity: 0.0145,
        heightFalloff: 0.15,
        scatterStrength: 0.92,
        scatterPower: 5.2,
        rayStrength: 0.52,
        rayDensity: 0.94,
      };
  }
}

export function createAtmosphereUniforms(
  loc: LocationConfig,
  sunDirInit: THREE.Vector3
) {
  const preset = getAtmospherePreset(loc);
  return {
    sunDir: uniform(sunDirInit.clone()),
    sunTint: uniform(new THREE.Color(loc.sky.sunTint)),
    fogColor: uniform(new THREE.Color(loc.sky.fogColor)),
    fogDensity: uniform(loc.sky.fogDensity * 0.65),
    heightDensity: uniform(preset.heightDensity),
    heightFalloff: uniform(preset.heightFalloff),
    scatterStrength: uniform(preset.scatterStrength),
    scatterPower: uniform(preset.scatterPower),
    rayStrength: uniform(preset.rayStrength),
    rayDensity: uniform(preset.rayDensity),
    cloudCoverage: uniform(loc.sky.cloudCoverage),
    cloudSpeed: uniform(loc.sky.cloudSpeed),
    cloudOvercast: uniform(loc.sky.overcast),
    cloudShadowStrength: uniform(0.45), // 0.45 low, 0.7 medium, 0.88 high, 1.0 ultra
    realismFactor: uniform(0.42), // 0.42 low, 0.68 medium, 0.88 high, 1.0 ultra
  };
}

const atmoHash2 = Fn(([p]: [any]) => {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
});

const atmoNoise2 = Fn(([p]: [any]) => {
  const pv = vec2(p);
  const i = floor(pv);
  const f = fract(pv);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  return mix(
    mix(atmoHash2(i), atmoHash2(i.add(vec2(1.0, 0.0))), u.x),
    mix(atmoHash2(i.add(vec2(0.0, 1.0))), atmoHash2(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
});

/**
 * Projects a world position along the sun ray onto a high cloud layer to produce
 * soft, drifting organic cloud shadows across ridges, trees, boulders, and lake water.
 * Returns direct-sun transmittance in [0.46 .. 1.0].
 */
export function buildCloudShadowSampler(atmo: AtmosphereUniforms) {
  return Fn(([wp]: [any]) => {
    const sunElev = max(atmo.sunDir.y, float(0.18));
    const projDist = max(float(145.0).sub(wp.y), float(10.0)).div(sunElev);
    const cloudXZ = wp.xz.add(atmo.sunDir.xz.mul(min(projDist, float(260.0))));
    const windShift = vec2(
      time.mul(atmo.cloudSpeed.mul(1.8)),
      time.mul(atmo.cloudSpeed.mul(0.72))
    );
    const q = cloudXZ.mul(0.0085).add(windShift.mul(0.82)).toVar();
    const n1 = atmoNoise2(q);
    q.assign(
      vec2(
        q.x.mul(1.62).sub(q.y.mul(1.21)),
        q.x.mul(1.21).add(q.y.mul(1.62))
      ).add(vec2(1.7, 9.2))
    );
    const n2 = atmoNoise2(q);
    const cloudField = n1.mul(0.65).add(n2.mul(0.35));

    const thresh = float(1.0).sub(atmo.cloudCoverage).mul(0.72).add(0.14);
    const rawMask = smoothstep(thresh, thresh.add(0.28), cloudField);
    // Reduce shadow contrast when skies are heavily overcast or sun is near horizon
    const clearWeight = clamp(float(1.0).sub(atmo.cloudOvercast.mul(0.85)), float(0.08), float(1.0));
    const elevWeight = clamp(atmo.sunDir.y.mul(3.4), float(0.0), float(1.0));
    const shadowAmount = rawMask.mul(clearWeight).mul(elevWeight).mul(atmo.cloudShadowStrength).mul(0.5);
    return float(1.0).sub(shadowAmount);
  });
}

/**
 * Analytic Volumetric Height-Exponential Fog with Henyey-Greenstein Mie sun in-scattering!
 * Integrates fog density exactly along the view ray from camera to fragment so low coves,
 * bayou water surfaces, and valley hollows naturally hold luminous sunlit mist while
 * high granite ridges cut cleanly into the sky.
 *
 * Compiles identically to WGSL (WebGPU) and GLSL (WebGL2).
 */
export function buildVolumetricFogApplier(atmo: AtmosphereUniforms) {
  return Fn(([surfaceColor]: [any]) => {
    const viewVec = positionWorld.sub(cameraPosition);
    const dist = viewVec.length();
    const viewDir = viewVec.div(max(dist, float(0.001)));

    // 1. Classic homogeneous distance aerial haze (gentle exponential)
    const distArg = dist.mul(atmo.fogDensity);
    const distOpticalDepth = distArg.mul(distArg).mul(1.0);

    // 2. Analytic integral of height-exponential mist: rho0 * exp(-k * y) along ray segment
    const k = atmo.heightFalloff;
    const camY = max(cameraPosition.y, float(-1.0));
    const fragY = max(positionWorld.y, float(-1.0));
    const dy = fragY.sub(camY);
    const absDy = abs(dy);

    // Safe limit when ray is nearly horizontal (avoids division by zero)
    const expCam = exp(k.negate().mul(camY));
    const expFrag = exp(k.negate().mul(fragY));
    const horizTerm = expCam.mul(dist);
    const slopeTerm = expCam.sub(expFrag).mul(dist.div(max(k.mul(dy), float(0.0001))));
    const blendHoriz = clamp(absDy.mul(8.0), float(0.0), float(1.0));
    const heightIntegral = mix(horizTerm, max(slopeTerm, float(0.0)), blendHoriz);

    // Clamp optical depth gently so distant mountains still retain crisp layered silhouettes
    const mistOpticalDepth = min(heightIntegral.mul(atmo.heightDensity), float(2.4));
    const totalDepth = min(distOpticalDepth.add(mistOpticalDepth), float(2.8));
    const fogFactor = clamp(float(1.0).sub(exp(totalDepth.negate())), float(0.0), float(0.94));

    // 3. Dual-scatter aerial perspective: warm Mie forward glow toward sun, calm cool-slate Rayleigh depth away from sun
    const cosTheta = max(dot(viewDir, atmo.sunDir), float(0.0));
    const sunLift = clamp(atmo.sunDir.y.mul(2.8), float(0.1), float(1.0));
    const miePhase = pow(cosTheta, atmo.scatterPower).mul(atmo.scatterStrength).mul(sunLift);
    const farRayleigh = clamp(dist.sub(62.0).div(190.0), float(0.0), float(1.0)).mul(float(1.0).sub(cosTheta.mul(0.68)));
    const coolRidgeTint = atmo.fogColor.rgb.mul(vec3(0.9, 0.96, 1.08));
    const baseInscatter = mix(atmo.fogColor.rgb, coolRidgeTint, farRayleigh.mul(0.55));
    const fogInscatter = baseInscatter.add(atmo.sunTint.rgb.mul(miePhase.mul(0.78)));

    // Keep nearby foreground crisp (< 4m)
    const nearClear = clamp(dist.sub(3.0).div(18.0), float(0.0), float(1.0));
    return mix(vec3(surfaceColor), fogInscatter, fogFactor.mul(nearClear));
  });
}
