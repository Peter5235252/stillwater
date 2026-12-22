import * as THREE from 'three/webgpu';
import {
  Fn,
  vec2,
  vec3,
  float,
  uniform,
  positionWorld,
  normalize,
  dot,
  max,
  pow,
  exp,
  mix,
  smoothstep,
  clamp,
  sin,
  fract,
  floor,
  time,
} from 'three/tsl';
import { LocationConfig, getSunDirection } from './locations';

const hash21 = Fn(([p]: [any]) => {
  const h = dot(p, vec2(127.1, 311.7));
  return fract(sin(h).mul(43758.5453123));
});

const noise2D = Fn(([p]: [any]) => {
  const pv = vec2(p);
  const i = floor(pv);
  const f = fract(pv);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  const a = hash21(i);
  const b = hash21(i.add(vec2(1.0, 0.0)));
  const c = hash21(i.add(vec2(0.0, 1.0)));
  const d = hash21(i.add(vec2(1.0, 1.0)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

const fbmClouds = Fn(([p]: [any]) => {
  const v = float(0.0).toVar();
  const a = float(0.5).toVar();
  const q = vec2(p).toVar();
  v.addAssign(noise2D(q).mul(a));
  q.assign(vec2(q.x.mul(1.62).sub(q.y.mul(1.21)), q.x.mul(1.21).add(q.y.mul(1.62))).add(vec2(1.7, 9.2)));
  a.mulAssign(0.5);

  v.addAssign(noise2D(q).mul(a));
  q.assign(vec2(q.x.mul(1.62).sub(q.y.mul(1.21)), q.x.mul(1.21).add(q.y.mul(1.62))).add(vec2(8.3, 2.8)));
  a.mulAssign(0.5);

  v.addAssign(noise2D(q).mul(a));
  q.assign(vec2(q.x.mul(1.62).sub(q.y.mul(1.21)), q.x.mul(1.21).add(q.y.mul(1.62))).add(vec2(4.1, 5.7)));
  a.mulAssign(0.5);

  v.addAssign(noise2D(q).mul(a));
  return v;
});

export interface SkySystem {
  mesh: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  sunDirection: THREE.Vector3;
  updateSun: (timeOffset: number) => void;
  updateShadowFocus: (focusX: number, focusZ: number) => void;
  setShadowQuality: (enabled: boolean, mapSize: number, radius: number) => void;
  setFogForScene: (scene: THREE.Scene) => void;
  setWeatherMood: (rainFactor: number, fogFactor: number, scene: THREE.Scene) => void;
  setRealismFactor: (factor: number) => void;
  getCloudParams: () => { coverage: number; overcast: number };
  bakeEnvironment: (renderer: THREE.WebGPURenderer, scene: THREE.Scene) => void;
  dispose: () => void;
}

const SHADOW_BOUND = 46; // Tight shadow frustum around boat -> ~4.5cm/texel razor-sharp shadows!
const SHADOW_MAP_SIZE = 2048;

export function createSkySystem(loc: LocationConfig): SkySystem {
  const sky = loc.sky;
  const sunDirVec = new THREE.Vector3(...getSunDirection(sky, 0)).normalize();

  const uSunDir = uniform(sunDirVec.clone());
  const uZenith = uniform(new THREE.Color(sky.zenithColor));
  const uHorizon = uniform(new THREE.Color(sky.horizonColor));
  const uSunTint = uniform(new THREE.Color(sky.sunTint));
  const uCloudColor = uniform(new THREE.Color(sky.cloudColor));
  const uCloudShadow = uniform(new THREE.Color(sky.cloudShadowColor));
  const uFogColor = uniform(new THREE.Color(sky.fogColor));
  const uOvercast = uniform(sky.overcast);
  const uCoverage = uniform(sky.cloudCoverage);
  const uSoftness = uniform(sky.cloudSoftness);
  const uCloudSpeed = uniform(sky.cloudSpeed);
  const uTurbidity = uniform(sky.turbidity);
  const uSkyRealism = uniform(0.0);

  const skyShader = Fn(() => {
    const dir = normalize(positionWorld);
    const elev = max(dir.y, float(0.0));

    // Rayleigh-inspired horizon-to-zenith atmospheric scattering gradient
    const horizonCurve = pow(max(float(1.0).sub(elev), float(0.0001)), float(2.5));
    const midBand = pow(max(float(1.0).sub(elev), float(0.0001)), float(6.0));
    const baseSky = mix(uZenith.rgb, uHorizon.rgb, horizonCurve).toVar();

    // Subtle deep-zenith Rayleigh sapphire clarity on High/Ultra clear days
    const zenithClarity = smoothstep(float(0.25), float(0.92), elev).mul(float(1.0).sub(uOvercast.mul(0.85))).mul(uSkyRealism);
    baseSky.assign(mix(baseSky, uZenith.rgb.mul(vec3(0.86, 0.94, 1.09)), zenithClarity.mul(0.24)));

    // Rich ozone twilight/alpine tint high toward zenith when sun is low
    const lowSun = clamp(float(0.45).sub(uSunDir.y).mul(1.8), float(0.0), float(1.0)).mul(float(1.0).sub(uOvercast.mul(0.8)));
    const warmBand = pow(max(float(1.0).sub(elev), float(0.0001)), float(4.2)).mul(lowSun).mul(0.32);
    baseSky.addAssign(uSunTint.rgb.mul(warmBand));

    // Anti-solar Belt of Venus pink-violet horizon glow when sun is low on High/Ultra
    const antiSun = max(dot(dir, uSunDir.negate()), float(0.0));
    const venusBand = smoothstep(float(0.0), float(0.24), elev).mul(float(1.0).sub(smoothstep(float(0.24), float(0.55), elev)));
    baseSky.addAssign(vec3(0.32, 0.2, 0.26).mul(venusBand).mul(pow(antiSun, float(2.2))).mul(lowSun).mul(uSkyRealism).mul(0.42));

    // Physical Henyey-Greenstein Mie scattering halo + crisp solar disk + bright corona (drives subtle bloom & god rays!)
    const sunDot = max(dot(dir, uSunDir), float(0.0001));
    const clearSky = float(1.0).sub(uOvercast.mul(0.82));
    const g = float(0.76);
    const g2 = g.mul(g);
    const hgDenom = pow(max(float(1.0).add(g2).sub(float(2.0).mul(g).mul(sunDot)), float(0.02)), float(1.5));
    const hgMie = float(1.0).sub(g2).div(hgDenom.mul(12.566)).mul(clearSky);
    const mieBroad = pow(sunDot, float(4.0)).mul(float(0.36).mul(uTurbidity.mul(0.22))).mul(clearSky);
    const mieTight = mix(pow(sunDot, float(32.0)).mul(0.75), hgMie.mul(0.42), uSkyRealism);
    const sunCorona = pow(sunDot, float(180.0)).mul(2.4).mul(clearSky);
    const sunDisk = smoothstep(float(0.99905), float(0.99972), sunDot).mul(float(12.2)).mul(float(1.0).sub(uOvercast.mul(0.9)));

    baseSky.addAssign(uSunTint.rgb.mul(mieBroad.mul(mix(float(0.42), float(1.0), midBand)).add(mieTight).add(sunCorona)));
    baseSky.addAssign(uSunTint.rgb.mul(sunDisk));

    // Below-horizon mirror bounce (matches atmospheric haze seamlessly for planar water reflections)
    const belowFade = smoothstep(float(0.04), float(-0.14), dir.y);
    baseSky.assign(mix(baseSky, uFogColor.rgb.mul(0.8), belowFade));

    // Multi-step Beer-Lambert lit volumetric-style cumulus clouds!
    const skyMask = smoothstep(float(0.01), float(0.22), dir.y);
    const invY = float(1.0).div(max(dir.y, float(0.11)));
    const cloudUV = dir.xz.mul(invY.mul(0.5));
    const windShift = vec2(time.mul(uCloudSpeed.mul(1.8)), time.mul(uCloudSpeed.mul(0.72)));

    const c1 = fbmClouds(cloudUV.add(windShift));
    const warpUV = cloudUV.add(vec2(c1.sub(0.5).mul(0.58), c1.sub(0.5).mul(0.38))).add(windShift.mul(1.32));
    const c2 = fbmClouds(warpUV.mul(1.95));
    // Fine cauliflower detail erosion on cloud edges unlocked on High/Ultra
    const c3 = fbmClouds(warpUV.mul(4.15).add(windShift.mul(0.62)));
    const cloudVal = mix(
      c1.mul(0.6).add(c2.mul(0.4)),
      c1.mul(0.54).add(c2.mul(0.32)).add(c3.mul(0.14)),
      uSkyRealism
    );

    const thresh = float(1.0).sub(uCoverage).mul(0.68).add(0.02);
    const softEdge = mix(uSoftness, uSoftness.mul(0.84), uSkyRealism);
    const density = smoothstep(thresh, thresh.add(softEdge), cloudVal).mul(skyMask);

    // 5-step exponentially spaced directional optical depth toward sun for deep volumetric self-shadowing & warm silver lining!
    const sunStep = uSunDir.xz.mul(0.082);
    const cS1 = fbmClouds(cloudUV.add(sunStep.mul(0.85)).add(windShift));
    const cS2 = fbmClouds(cloudUV.add(sunStep.mul(1.9)).add(windShift));
    const cS3 = fbmClouds(cloudUV.add(sunStep.mul(3.4)).add(windShift));
    const cS4 = fbmClouds(cloudUV.add(sunStep.mul(5.4)).add(windShift));
    const cS5 = fbmClouds(cloudUV.add(sunStep.mul(8.2)).add(windShift));
    const sunDepth = max(cS1.sub(thresh), float(0.0))
      .add(max(cS2.sub(thresh), float(0.0)).mul(0.75))
      .add(max(cS3.sub(thresh), float(0.0)).mul(0.48))
      .add(max(cS4.sub(thresh), float(0.0)).mul(0.32).mul(uSkyRealism))
      .add(max(cS5.sub(thresh), float(0.0)).mul(0.22).mul(uSkyRealism));

    // Beer-Lambert transmittance + dual-scale powder scattering (crisp sunlit rims with plush cool-slate bellies!)
    const beer = exp(sunDepth.negate().mul(mix(float(2.45), float(2.85), uSkyRealism)));
    const powder = float(1.0).sub(exp(density.negate().mul(3.15)));
    const lit = clamp(beer.mul(mix(float(0.62), float(1.42), powder)).add(float(0.13)), float(0.0), float(1.0));

    // Dual-lobe Henyey-Greenstein scattering (crisp forward silver lining + subtle soft back glow)
    const hgForward = pow(sunDot, float(9.2)).mul(float(1.0).sub(density.mul(0.55))).mul(clearSky);
    const hgSilver = pow(sunDot, float(26.0)).mul(float(1.0).sub(density)).mul(density).mul(2.4).mul(clearSky).mul(uSkyRealism);
    const hgSoft = pow(sunDot, float(2.4)).mul(0.32).mul(beer);
    const coolShadowBase = mix(uCloudShadow.rgb, uZenith.rgb.mul(0.66), float(0.22));
    const cloudBase = mix(coolShadowBase, uCloudColor.rgb, lit);
    // Warm sunlit underbelly glow on low-angle golden hour clouds
    const underbelly = pow(sunDot, float(2.8)).mul(lowSun).mul(0.56).mul(beer);
    const cloudCol = cloudBase.add(uSunTint.rgb.mul(hgForward.mul(1.22).add(hgSilver).add(hgSoft).add(underbelly)));

    const finalColor = mix(baseSky, cloudCol, density.mul(mix(float(0.93), float(0.985), uOvercast))).toVar();

    // Soft mid-altitude altocumulus dappled veil adding parallax depth behind cumulus layer
    const altoUV = dir.xz.mul(invY.mul(0.36)).add(vec2(time.mul(uCloudSpeed.mul(0.92)), time.mul(uCloudSpeed.mul(0.22))));
    const altoN = fbmClouds(altoUV.mul(1.45));
    const altoMask = smoothstep(float(0.48), float(0.82), altoN).mul(skyMask).mul(float(1.0).sub(density.mul(0.85)));
    const altoCol = mix(uCloudShadow.rgb.mul(1.12), uCloudColor.rgb, clamp(beer.mul(0.65).add(0.35), float(0.0), float(1.0)));
    finalColor.assign(mix(finalColor, altoCol.add(uSunTint.rgb.mul(hgSoft.mul(0.45))), altoMask.mul(0.28)));

    // High altitude windswept cirrus wisps with soft sunlit sheen
    const cirrusUV = dir.xz.mul(invY.mul(0.22)).add(vec2(time.mul(uCloudSpeed.mul(0.55)), time.mul(uCloudSpeed.mul(-0.28))));
    const cirrus = smoothstep(float(0.54), float(0.86), fbmClouds(vec2(cirrusUV.x.mul(2.8), cirrusUV.y.mul(0.68))));
    finalColor.assign(
      mix(
        finalColor,
        uCloudColor.rgb.add(uSunTint.rgb.mul(pow(sunDot, float(4.2)).mul(0.32))),
        cirrus.mul(skyMask).mul(0.32).mul(float(1.0).sub(uOvercast.mul(0.68)))
      )
    );

    // Subtle horizon atmospheric veil matching scene.fog
    const hazeFactor = pow(max(float(1.0).sub(max(dir.y, float(0.0))), float(0.0001)), float(5.0)).mul(0.66);
    finalColor.assign(mix(finalColor, uFogColor.rgb, hazeFactor));

    return finalColor;
  });

  const skyGeo = new THREE.SphereGeometry(520, 48, 32);
  const skyMat = new THREE.MeshBasicNodeMaterial();
  skyMat.side = THREE.BackSide;
  skyMat.depthWrite = false;
  skyMat.fog = false;
  skyMat.colorNode = skyShader();

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'sky_dome';
  mesh.frustumCulled = false;

  // Tightly focused directional sun light with target snapped to boat for crisp 5.5cm/texel shadows!
  const sunLight = new THREE.DirectionalLight(new THREE.Color(sky.sunTint), sky.sunIntensity);
  sunLight.position.copy(sunDirVec).multiplyScalar(120);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sunLight.shadow.camera.near = 15;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -SHADOW_BOUND;
  sunLight.shadow.camera.right = SHADOW_BOUND;
  sunLight.shadow.camera.top = SHADOW_BOUND;
  sunLight.shadow.camera.bottom = -SHADOW_BOUND;
  sunLight.shadow.bias = -0.00028;
  sunLight.shadow.normalBias = 0.02;
  sunLight.shadow.radius = 2.4;

  // Cool sky / earthy ground hemisphere GI bounce
  const hemiLight = new THREE.HemisphereLight(
    new THREE.Color(sky.ambientSkyColor),
    new THREE.Color(sky.ambientGroundColor),
    sky.ambientIntensity
  );

  // Soft cool sky-fill from the anti-solar hemisphere separates shadows from the warm key light
  const fillLight = new THREE.DirectionalLight(
    new THREE.Color(sky.ambientSkyColor).lerp(new THREE.Color('#7ea9df'), 0.48),
    sky.sunIntensity * 0.14
  );
  fillLight.castShadow = false;
  fillLight.position.set(-sunDirVec.x * 90, 58, -sunDirVec.z * 90);

  let envRT: THREE.RenderTarget | null = null;
  let activeShadowMapSize = SHADOW_MAP_SIZE;
  const shadowFocusTarget = new THREE.Vector3(loc.spawnX, 0, loc.spawnZ);

  const updateSun = (timeOffset: number) => {
    const d = getSunDirection(sky, timeOffset);
    sunDirVec.set(d[0], d[1], d[2]).normalize();
    uSunDir.value.copy(sunDirVec);

    const warmth = THREE.MathUtils.clamp((0.38 - sunDirVec.y) * 2.25, 0, 1);
    const baseSun = new THREE.Color(sky.sunTint);
    const golden = new THREE.Color('#ffba6b');
    baseSun.lerp(golden, warmth * (1 - sky.overcast * 0.72));
    sunLight.color.copy(baseSun);
    uSunTint.value.copy(baseSun);
    sunLight.position.copy(shadowFocusTarget).addScaledVector(sunDirVec, 120);
    sunLight.target.position.copy(shadowFocusTarget);
    sunLight.target.updateMatrixWorld();

    // Reposition sky fill opposite the sun while keeping it elevated
    fillLight.position.set(-sunDirVec.x * 90, 52 + sunDirVec.y * 26, -sunDirVec.z * 90);
    fillLight.target.position.set(0, 0, 0);
    fillLight.target.updateMatrixWorld();
  };

  // Texel-snapped shadow camera tracking matched to activeShadowMapSize prevents shimmering on both 2K High and 4K Ultra!
  const updateShadowFocus = (focusX: number, focusZ: number) => {
    const worldUnitsPerTexel = (SHADOW_BOUND * 2) / Math.max(256, activeShadowMapSize);
    const sx = Math.round(focusX / worldUnitsPerTexel) * worldUnitsPerTexel;
    const sz = Math.round(focusZ / worldUnitsPerTexel) * worldUnitsPerTexel;
    shadowFocusTarget.set(sx, 0, sz);
    sunLight.target.position.set(sx, 0, sz);
    sunLight.position.set(sx + sunDirVec.x * 120, sunDirVec.y * 120, sz + sunDirVec.z * 120);
    sunLight.target.updateMatrixWorld();
  };

  const setFogForScene = (scene: THREE.Scene) => {
    // Keep built-in exponential fog soft so analytic volumetric height fog provides rich cove/swamp mist without double-fogging
    scene.fog = new THREE.FogExp2(new THREE.Color(sky.fogColor), sky.fogDensity * 0.58);
    scene.background = new THREE.Color(sky.fogColor);
  };

  const baseFogColor = new THREE.Color(sky.fogColor);
  const rainFogColor = new THREE.Color('#6a7780');
  const fogMoodColor = new THREE.Color(sky.fogColor).lerp(new THREE.Color('#b6c1c4'), 0.32);
  const baseCloudColor = new THREE.Color(sky.cloudColor);
  const rainCloudColor = new THREE.Color('#6a757e');
  const baseCloudShadow = new THREE.Color(sky.cloudShadowColor);
  const rainCloudShadow = new THREE.Color('#323c44');
  const baseZenith = new THREE.Color(sky.zenithColor);
  const rainZenith = new THREE.Color('#3e4c56');
  const _workColor = new THREE.Color();

  const setWeatherMood = (rainFactor: number, fogFactor: number, scene: THREE.Scene) => {
    const r = THREE.MathUtils.clamp(rainFactor, 0, 1);
    const f = THREE.MathUtils.clamp(fogFactor, 0, 1);
    const overcastTarget = THREE.MathUtils.clamp(sky.overcast + r * (0.94 - sky.overcast) + f * 0.35, 0, 0.98);
    uOvercast.value = overcastTarget;
    uCoverage.value = THREE.MathUtils.clamp(sky.cloudCoverage + r * 0.36 + f * 0.14, 0, 0.96);

    _workColor.copy(baseCloudColor).lerp(rainCloudColor, r * 0.85);
    uCloudColor.value.copy(_workColor);
    _workColor.copy(baseCloudShadow).lerp(rainCloudShadow, r * 0.85);
    uCloudShadow.value.copy(_workColor);
    _workColor.copy(baseZenith).lerp(rainZenith, r * 0.78);
    uZenith.value.copy(_workColor);

    _workColor.copy(baseFogColor).lerp(fogMoodColor, f * 0.65).lerp(rainFogColor, r * 0.72);
    uFogColor.value.copy(_workColor);
    uHorizon.value.copy(_workColor).lerp(new THREE.Color(sky.horizonColor), Math.max(0, 1 - r * 0.8 - f * 0.55));

    sunLight.intensity = sky.sunIntensity * (1 - r * 0.68 - f * 0.32);
    hemiLight.intensity = sky.ambientIntensity * (1 + r * 0.24 + f * 0.18);
    // Overcast skies scatter more ambient fill into shadows, softening contrast naturally
    fillLight.intensity = sky.sunIntensity * (0.14 + r * 0.17 + f * 0.1);

    const fogMult = 1 + f * 1.45 + r * 0.62;
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(_workColor);
      scene.fog.density = sky.fogDensity * 0.58 * fogMult;
    }
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(_workColor);
    }
  };

  const bakeEnvironment = (renderer: THREE.WebGPURenderer, scene: THREE.Scene) => {
    try {
      const envScene = new THREE.Scene();
      const envMesh = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 16), skyMat);
      envScene.add(envMesh);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const prevEnv = envRT;
      envRT = pmrem.fromScene(envScene, 0.03);
      scene.environment = envRT.texture;
      if (prevEnv) prevEnv.dispose();
      envMesh.geometry.dispose();
      pmrem.dispose();
    } catch {
      // Fallback safely to hemisphere + directional rig
    }
  };

  const dispose = () => {
    skyGeo.dispose();
    skyMat.dispose();
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
  };

  const setShadowQuality = (enabled: boolean, mapSize: number, radius: number) => {
    sunLight.castShadow = enabled;
    sunLight.shadow.radius = radius;
    const clamped = Math.max(256, Math.min(4096, Math.round(mapSize)));
    activeShadowMapSize = clamped;
    if (enabled && (sunLight.shadow.mapSize.x !== clamped || sunLight.shadow.mapSize.y !== clamped)) {
      sunLight.shadow.mapSize.set(clamped, clamped);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
      sunLight.shadow.needsUpdate = true;
    }
  };

  const setRealismFactor = (factor: number) => {
    uSkyRealism.value = THREE.MathUtils.clamp(factor, 0, 1);
  };

  const getCloudParams = () => ({
    coverage: uCoverage.value,
    overcast: uOvercast.value,
  });

  return {
    mesh,
    sunLight,
    fillLight,
    hemiLight,
    sunDirection: sunDirVec,
    updateSun,
    updateShadowFocus,
    setShadowQuality,
    setFogForScene,
    setWeatherMood,
    setRealismFactor,
    getCloudParams,
    bakeEnvironment,
    dispose,
  };
}
