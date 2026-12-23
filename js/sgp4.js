// SGP4 satellite orbit propagation (near-Earth satellites, period < 225 minutes), following
// Vallado, Crawford, Hujsak & Kelso, "Revisiting Spacetrack Report #3" (AIAA 2006-6753), WGS-72 constants.
// Deep-space objects (geostationary, Molniya...) are not handled: parseTle marks them and callers skip them.

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const MU = 398600.8, RE = 6378.135, XKE = 60 / Math.sqrt(RE * RE * RE / MU);
const J2 = 0.001082616, J3 = -0.00000253881, J4 = -0.00000165597, J3OJ2 = J3 / J2;
const X2O3 = 2 / 3;

// "12345-6" style TLE exponent fields
const expo = s => { s = s.trim(); if (!s) return 0; const m = s.match(/^([+-]?)(\d+)([+-]\d)$/); return m ? +(m[1] + '0.' + m[2]) * 10 ** +m[3] : +s; };

export function parseTle(name, l1, l2) {
  if (!l1 || !l2 || l1[0] !== '1' || l2[0] !== '2') return null;
  const yy = +l1.slice(18, 20), day = +l1.slice(20, 32);
  const year = yy < 57 ? 2000 + yy : 1900 + yy;
  const epochMs = Date.UTC(year, 0, 1) + (day - 1) * 86400000;
  const s = {
    name: name.trim(), norad: +l1.slice(2, 7), intl: l1.slice(9, 17).trim(), epochMs,
    bstar: expo(l1.slice(53, 61)),
    inclo: +l2.slice(8, 16) * D2R, nodeo: +l2.slice(17, 25) * D2R, ecco: +('0.' + l2.slice(26, 33).trim()),
    argpo: +l2.slice(34, 42) * D2R, mo: +l2.slice(43, 51) * D2R, no: +l2.slice(52, 63) * TAU / 1440,
  };
  if (!(s.no > 0) || !isFinite(s.ecco)) return null;
  init(s);
  return s;
}

// CelesTrak/Space-Track OMM record (FORMAT=json), which also carries 6-digit catalogue numbers that TLEs cannot
export function fromOmm(o) {
  const ep = Date.parse(o.EPOCH.endsWith('Z') ? o.EPOCH : o.EPOCH + 'Z');
  const s = {
    name: String(o.OBJECT_NAME || '').trim(), norad: +o.NORAD_CAT_ID, intl: String(o.OBJECT_ID || ''), epochMs: ep,
    bstar: +o.BSTAR || 0, inclo: o.INCLINATION * D2R, nodeo: o.RA_OF_ASC_NODE * D2R, ecco: +o.ECCENTRICITY,
    argpo: o.ARG_OF_PERICENTER * D2R, mo: o.MEAN_ANOMALY * D2R, no: o.MEAN_MOTION * TAU / 1440, revs: +o.REV_AT_EPOCH || 0,
  };
  if (!(s.no > 0) || !isFinite(ep) || !(s.ecco >= 0 && s.ecco < 1)) return null;
  init(s);
  return s;
}

export function parseTleText(text) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+$/, '')).filter(Boolean);
  const out = [];
  for (let i = 0; i + 2 < lines.length + 1; i++) {
    if (lines[i + 1]?.[0] === '1' && lines[i + 2]?.[0] === '2' && lines[i][0] !== '1' && lines[i][0] !== '2') {
      const s = parseTle(lines[i], lines[i + 1], lines[i + 2]);
      if (s) out.push(s);
      i += 2;
    }
  }
  return out;
}

function init(s) {
  const { ecco, inclo, argpo, mo, bstar } = s;
  // un-Kozai the mean motion
  const eccsq = ecco * ecco, omeosq = 1 - eccsq, rteosq = Math.sqrt(omeosq);
  const cosio = Math.cos(inclo), cosio2 = cosio * cosio;
  const ak = (XKE / s.no) ** X2O3;
  const d1 = 0.75 * J2 * (3 * cosio2 - 1) / (rteosq * omeosq);
  let del = d1 / (ak * ak);
  const adel = ak * (1 - del * del - del * (1 / 3 + 134 * del * del / 81));
  del = d1 / (adel * adel);
  const no = s.no / (1 + del);
  const ao = (XKE / no) ** X2O3;
  const sinio = Math.sin(inclo), po = ao * omeosq;
  const con42 = 1 - 5 * cosio2, con41 = -con42 - cosio2 - cosio2;
  const posq = po * po, rp = ao * (1 - ecco);
  s.deep = TAU / no >= 225;
  Object.assign(s, { nu: no, ao, con41, x1mth2: 1 - cosio2, x7thm1: 7 * cosio2 - 1, cosio, sinio });

  const ss = 78 / RE + 1, qzms2t = ((120 - 78) / RE) ** 4;
  s.isimp = rp < 220 / RE + 1;
  let sfour = ss, qzms24 = qzms2t;
  const perige = (rp - 1) * RE;
  if (perige < 156) {
    sfour = perige < 98 ? 20 : perige - 78;
    qzms24 = ((120 - sfour) / RE) ** 4;
    sfour = sfour / RE + 1;
  }
  const pinvsq = 1 / posq, tsi = 1 / (ao - sfour);
  const eta = ao * ecco * tsi, etasq = eta * eta, eeta = ecco * eta;
  const psisq = Math.abs(1 - etasq);
  const coef = qzms24 * tsi ** 4, coef1 = coef / psisq ** 3.5;
  const cc2 = coef1 * no * (ao * (1 + 1.5 * etasq + eeta * (4 + etasq)) + 0.375 * J2 * tsi / psisq * con41 * (8 + 3 * etasq * (8 + etasq)));
  const cc1 = bstar * cc2;
  const cc3 = ecco > 1e-4 ? -2 * coef * tsi * J3OJ2 * no * sinio / ecco : 0;
  const cc4 = 2 * no * coef1 * ao * omeosq * (eta * (2 + 0.5 * etasq) + ecco * (0.5 + 2 * etasq) -
    J2 * tsi / (ao * psisq) * (-3 * con41 * (1 - 2 * eeta + etasq * (1.5 - 0.5 * eeta)) + 0.75 * s.x1mth2 * (2 * etasq - eeta * (1 + etasq)) * Math.cos(2 * argpo)));
  const cc5 = 2 * coef1 * ao * omeosq * (1 + 2.75 * (etasq + eeta) + eeta * etasq);
  const cosio4 = cosio2 * cosio2;
  const temp1 = 1.5 * J2 * pinvsq * no, temp2 = 0.5 * temp1 * J2 * pinvsq, temp3 = -0.46875 * J4 * pinvsq * pinvsq * no;
  s.mdot = no + 0.5 * temp1 * rteosq * con41 + 0.0625 * temp2 * rteosq * (13 - 78 * cosio2 + 137 * cosio4);
  s.argpdot = -0.5 * temp1 * con42 + 0.0625 * temp2 * (7 - 114 * cosio2 + 395 * cosio4) + temp3 * (3 - 36 * cosio2 + 49 * cosio4);
  const xhdot1 = -temp1 * cosio;
  s.nodedot = xhdot1 + (0.5 * temp2 * (4 - 19 * cosio2) + 2 * temp3 * (3 - 7 * cosio2)) * cosio;
  s.omgcof = bstar * cc3 * Math.cos(argpo);
  s.xmcof = ecco > 1e-4 ? -X2O3 * coef * bstar / eeta : 0;
  s.nodecf = 3.5 * omeosq * xhdot1 * cc1;
  s.t2cof = 1.5 * cc1;
  s.xlcof = -0.25 * J3OJ2 * sinio * (3 + 5 * cosio) / (Math.abs(cosio + 1) > 1.5e-12 ? 1 + cosio : 1.5e-12);
  s.aycof = -0.5 * J3OJ2 * sinio;
  s.delmo = (1 + eta * Math.cos(mo)) ** 3;
  s.sinmao = Math.sin(mo);
  Object.assign(s, { cc1, cc4, cc5, eta });
  if (!s.isimp) {
    const cc1sq = cc1 * cc1, d2 = 4 * ao * tsi * cc1sq, temp = d2 * tsi * cc1 / 3;
    const d3 = (17 * ao + sfour) * temp, d4 = 0.5 * temp * ao * tsi * (221 * ao + 31 * sfour) * cc1;
    Object.assign(s, { d2, d3, d4, t3cof: d2 + 2 * cc1sq, t4cof: 0.25 * (3 * d3 + cc1 * (12 * d2 + 10 * cc1sq)),
      t5cof: 0.2 * (3 * d4 + 12 * cc1 * d3 + 6 * d2 * d2 + 15 * cc1sq * (2 * d2 + cc1sq)) });
  }
}

const fmod = (a, b) => a - b * Math.trunc(a / b);

// Position (km) and velocity (km/s) in the TEME frame, `t` minutes after the element epoch. Null if the orbit has decayed.
export function propagate(s, t) {
  const xmdf = s.mo + s.mdot * t, argpdf = s.argpo + s.argpdot * t, nodedf = s.nodeo + s.nodedot * t;
  let argpm = argpdf, mm = xmdf;
  const t2 = t * t;
  let nodem = nodedf + s.nodecf * t2, tempa = 1 - s.cc1 * t, tempe = s.bstar * s.cc4 * t, templ = s.t2cof * t2;
  if (!s.isimp) {
    const delomg = s.omgcof * t, delm = s.xmcof * ((1 + s.eta * Math.cos(xmdf)) ** 3 - s.delmo), temp = delomg + delm;
    mm = xmdf + temp; argpm = argpdf - temp;
    const t3 = t2 * t, t4 = t3 * t;
    tempa -= s.d2 * t2 + s.d3 * t3 + s.d4 * t4;
    tempe += s.bstar * s.cc5 * (Math.sin(mm) - s.sinmao);
    templ += s.t3cof * t3 + t4 * (s.t4cof + t * s.t5cof);
  }
  let nm = s.nu, em = s.ecco;
  const am = (XKE / nm) ** X2O3 * tempa * tempa;
  nm = XKE / am ** 1.5;
  em -= tempe;
  if (em >= 1 || em < -0.001 || am < 0.95) return null;
  if (em < 1e-6) em = 1e-6;
  mm += s.nu * templ;
  let xlm = mm + argpm + nodem;
  nodem = fmod(nodem, TAU); argpm = fmod(argpm, TAU); xlm = fmod(xlm, TAU);
  mm = fmod(xlm - argpm - nodem, TAU);
  // long-period periodics
  const axnl = em * Math.cos(argpm);
  let temp = 1 / (am * (1 - em * em));
  const aynl = em * Math.sin(argpm) + temp * s.aycof;
  const xl = mm + argpm + nodem + temp * s.xlcof * axnl;
  // Kepler's equation
  const u = fmod(xl - nodem, TAU);
  let eo1 = u, tem5 = 9999.9, sineo1 = 0, coseo1 = 0;
  for (let k = 0; Math.abs(tem5) >= 1e-12 && k < 10; k++) {
    sineo1 = Math.sin(eo1); coseo1 = Math.cos(eo1);
    tem5 = (u - aynl * coseo1 + axnl * sineo1 - eo1) / (1 - coseo1 * axnl - sineo1 * aynl);
    if (Math.abs(tem5) >= 0.95) tem5 = tem5 > 0 ? 0.95 : -0.95;
    eo1 += tem5;
  }
  // short-period periodics
  const ecose = axnl * coseo1 + aynl * sineo1, esine = axnl * sineo1 - aynl * coseo1;
  const el2 = axnl * axnl + aynl * aynl, pl = am * (1 - el2);
  if (pl < 0) return null;
  const rl = am * (1 - ecose), rdotl = Math.sqrt(am) * esine / rl, rvdotl = Math.sqrt(pl) / rl;
  const betal = Math.sqrt(1 - el2);
  temp = esine / (1 + betal);
  const sinu = am / rl * (sineo1 - aynl - axnl * temp), cosu = am / rl * (coseo1 - axnl + aynl * temp);
  let su = Math.atan2(sinu, cosu);
  const sin2u = (cosu + cosu) * sinu, cos2u = 1 - 2 * sinu * sinu;
  temp = 1 / pl;
  const temp1 = 0.5 * J2 * temp, temp2 = temp1 * temp;
  const mrt = rl * (1 - 1.5 * temp2 * betal * s.con41) + 0.5 * temp1 * s.x1mth2 * cos2u;
  su -= 0.25 * temp2 * s.x7thm1 * sin2u;
  const xnode = nodem + 1.5 * temp2 * s.cosio * sin2u;
  const xinc = s.inclo + 1.5 * temp2 * s.cosio * s.sinio * cos2u;
  const mvt = rdotl - nm * temp1 * s.x1mth2 * sin2u / XKE;
  const rvdot = rvdotl + nm * temp1 * (s.x1mth2 * cos2u + 1.5 * s.con41) / XKE;
  if (mrt < 1) return null;
  const sinsu = Math.sin(su), cossu = Math.cos(su), snod = Math.sin(xnode), cnod = Math.cos(xnode);
  const sini = Math.sin(xinc), cosi = Math.cos(xinc);
  const xmx = -snod * cosi, xmy = cnod * cosi;
  const ux = xmx * sinsu + cnod * cossu, uy = xmy * sinsu + snod * cossu, uz = sini * sinsu;
  const vx = xmx * cossu - cnod * sinsu, vy = xmy * cossu - snod * sinsu, vz = sini * cossu;
  const vk = RE * XKE / 60;
  return {
    r: [mrt * ux * RE, mrt * uy * RE, mrt * uz * RE],
    v: [(mvt * ux + rvdot * vx) * vk, (mvt * uy + rvdot * vy) * vk, (mvt * uz + rvdot * vz) * vk],
  };
}

export const propagateAt = (s, ms) => propagate(s, (ms - s.epochMs) / 60000);
