// Sunlight through the air over Patna.
const DEG = Math.PI / 180;

// Rayleigh optical depth (R, G, B) and the dust/smoke aerosol optical depth at 550 nm.
const TAU_R = [.036, .098, .24], AOD_550 = .42;

// Fraction of direct sunlight (R, G, B) that reaches the ground with the sun at altitude `alt` (radians),
// relative to an overhead sun: Rayleigh plus aerosol extinction along the Kasten-Young air mass. `haze`
// (0..1) thickens the aerosol. Gives the real white-noon / gold / red-orange sunset progression.
export function sunTransmittance(alt, haze, out) {
  const h = Math.max(alt / DEG, -1);
  const m = 1 / (Math.sin(Math.max(h, 0) * DEG) + .50572 * Math.pow(Math.max(h, 0) + 6.07995, -1.6364));
  const aod = AOD_550 * (.6 + 1.2 * haze), lam = [.68, .55, .44];
  for (let i = 0; i < 3; i++) out[i] = Math.exp(-(TAU_R[i] + aod * Math.pow(lam[i] / .55, -1.3)) * (m - 1));
  return out;
}
