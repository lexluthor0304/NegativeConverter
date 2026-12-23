"""A colour negative photographed by a digital camera, simulated over the spectrum.

scene -> layer exposure -> dye densities -> scan light -> sensor -> colour matrix.
Everything the converter sees is known, so a balance can be fitted to it and a
print compared with the scene.

The films are not any manufacturer's. Each is drawn at random from ranges that hold
for C-41 films in general, as textbooks on colour photography give them: where the
dyes absorb and where they should not, how coloured couplers cancel that and leave the
orange mask, how steep the layers are and where they begin. Cameras are measured ones;
docs/print-model.md says where that data comes from, and NC_PRINT_DATA names the folder
it was downloaded to.
"""
import json
import os

import colour
import numpy as np

DATA = os.environ.get('NC_PRINT_DATA', '')
CAMERA_DATA = os.path.join(DATA, 'rawtoaces-data', 'data')

WAVES = np.arange(400, 701, 5.0)
SHAPE = colour.SpectralShape(400, 700, 5)
CMF = colour.MSDS_CMFS['CIE 1931 2 Degree Standard Observer'].copy().align(SHAPE).values
XYZ_TO_SRGB = np.array([[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]])
LUMA = [0.2126, 0.7152, 0.0722]
STATUS_M = [int(np.argmin(abs(WAVES - wave))) for wave in (640, 545, 440)]

CAMERAS = ['Sony_ILCE-7M4', 'Sony_ILCE-7RM4', 'Sony_ILCE-6400', 'Canon_EOS_R5', 'Canon_EOS_5D_Mark_II', 'Canon_EOS_200D', 'Nikon_D850',
           'Nikon_D810', 'Nikon_D5300', 'Nikon_Z_f', 'Fujifilm_X-T3', 'Fujifilm_GFX_100', 'Panasonic_DC-GX9', 'Hasselblad_L1D-20c']
LIGHTS = ['D50', 'LED-B3', 'LED-B4', 'LED-B5', 'LED-BH1', 'LED-V1', 'LED-V2', 'Phosphor LED YAG', 'LED-RGB1']
LIGHT_SHARES = np.array([3, 2, 3, 2, 1, 1, 2, 2, .6]) / 16.6


def srgb_encode(x):
    x = np.clip(x, 0, None)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(np.maximum(x, 1e-12), 1 / 2.4) - 0.055)


def srgb_decode(x):
    return np.where(x <= 0.04045, x / 12.92, ((np.maximum(x, 0) + 0.055) / 1.055) ** 2.4)


def illuminant(name):
    """Spectral power of a CIE illuminant or light source by name, or of daylight or a lamp by kelvins."""
    if isinstance(name, (int, float)):
        if name >= 4000:
            xy = colour.temperature.CCT_to_xy_CIE_D(float(name) * 1.4388 / 1.4380)
            return colour.sd_CIE_illuminant_D_series(xy).copy().align(SHAPE).values
        return colour.sd_blackbody(float(name), SHAPE).values
    source = colour.SDS_ILLUMINANTS if name in colour.SDS_ILLUMINANTS else colour.SDS_LIGHT_SOURCES
    power = source[name].copy().align(SHAPE).values
    return np.maximum(power / power.max() * 100, 0)


def reflectance_basis():
    """Three smooth spectra that sum to one and reproduce the sRGB primaries under D65."""
    from scipy.optimize import minimize
    cache = os.path.join(DATA, 'reflectance-basis.npy')
    if os.path.exists(cache):
        return np.load(cache)
    n = len(WAVES)
    light = illuminant('D65')
    to_rgb = (XYZ_TO_SRGB @ (CMF * light[:, None]).T) / np.sum(light * CMF[:, 1])
    to_rgb = to_rgb / (to_rgb @ np.ones(n))[:, None]
    curve, step = np.diff(np.eye(n), 2, axis=0), np.diff(np.eye(n), axis=0)
    split = lambda v: (v[:n], v[n:], 1 - v[:n] - v[n:])
    roughness = 2 * curve.T @ curve + 2e-4 * step.T @ step

    def cost(v):
        return sum(np.sum((curve @ x) ** 2) + 1e-4 * np.sum(np.diff(x) ** 2) for x in split(v))

    def gradient(v):
        red, green, blue = split(v)
        return np.concatenate([roughness @ (red - blue), roughness @ (green - blue)])

    zeros = np.zeros_like(to_rgb)
    constraints = [
        {'type': 'eq', 'fun': lambda v: np.concatenate([to_rgb @ v[:n] - [1, 0, 0], to_rgb @ v[n:] - [0, 1, 0]]),
         'jac': lambda v: np.block([[to_rgb, zeros], [zeros, to_rgb]])},
        {'type': 'ineq', 'fun': lambda v: 1 - v[:n] - v[n:], 'jac': lambda v: np.hstack([-np.eye(n), -np.eye(n)])}]
    start = np.concatenate([np.where(WAVES > 590, .9, .05), np.where((WAVES > 490) & (WAVES <= 590), .9, .05)])
    found = minimize(cost, start, jac=gradient, bounds=[(0, 1)] * (2 * n), constraints=constraints, method='SLSQP',
                     options=dict(maxiter=400, ftol=1e-10))
    basis = np.stack(split(found.x), 1)
    np.save(cache, basis)
    return basis


BASIS = reflectance_basis() if DATA else None


def band(centre, left, right=None):
    """An absorption or sensitivity band, 1 at its peak, with a width of its own on each side."""
    return np.exp(-.5 * ((WAVES - centre) / np.where(WAVES < centre, left, right or left)) ** 2)


# What a film is drawn from: (lowest, highest) of each trait, wavelengths in nm. Dyes and
# layers follow what textbooks give for C-41 films; calibrate_films.py has set the middles so
# that the average film has the constants of filmLayers.js and a data sheet's base densities.
FILMS = {
    # where each layer sees, and how far to either side
    'red layer': (628, 652), 'red left': (26, 38), 'red right': (12, 19), 'red leak': (0, .02),
    'green layer': (542, 558), 'green left': (24, 34), 'green right': (16, 23), 'green leak': (.02, .12),
    'blue layer': (436, 468), 'blue left': (24, 36), 'blue right': (16, 26),
    # the dyes, and the absorption each should not have
    'cyan peak': (692, 714), 'cyan left': (61, 73), 'cyan right': (42, 60), 'cyan wrong green': (0.038, 0.088), 'cyan wrong blue': (0.025, 0.075),
    'magenta peak': (541.3, 549.3), 'magenta left': (29, 34), 'magenta right': (25, 30), 'magenta wrong blue': (0.057, 0.137), 'magenta wrong red': (-0.011, 0.019),
    'yellow peak': (449.1, 458.1), 'yellow left': (36, 42), 'yellow right': (30, 36), 'yellow wrong green': (-0.03, 0),
    # the coloured couplers: the share of the wrong absorption they cancel, and what is left undeveloped
    'green mask': (1.695, 2.005), 'green mask peak': (542, 552), 'green mask left': (68, 90), 'green mask right': (24, 32), 'cyan blue mask': (.4, 1.0),
    'blue mask': (1.185, 1.485), 'blue mask peak': (434, 446), 'blue mask right': (26, 36), 'coupler': (1.029, 1.329),
    'base grey': (.05, .14), 'base yellow': (.03, .20),
    # the curves of a neutral, density against decades of light
    'red slope': (0.547, 0.607), 'green slope': (0.633, 0.693), 'blue slope': (0.654, 0.734), 'slope': (0.94, 1.06),
    'toe': (-1.55, -1.25), 'red toe': (-0.069, 0.031), 'green toe': (-0.08, 0.02), 'blue toe': (-0.004, 0.136), 'toe width': (0.402, 0.602),
    'red full': (1.625, 2.425), 'green full': (1.939, 2.739), 'blue full': (2.379, 3.179), 'inhibition': (.04, .16),
}


class Film:
    """A colour negative film drawn from `rng`. The densities of its three layers are those of
    their image dyes at the peak: cyan, magenta and yellow for the red, green and blue layer."""

    def __init__(self, rng, masked=True):
        t = {name: rng.uniform(*limits) for name, limits in FILMS.items()}
        self.sensitivity = np.stack([
            band(t['red layer'], t['red left'], t['red right']) + t['red leak'] * band(560, 30),
            band(t['green layer'], t['green left'], t['green right']) + t['green leak'] * band(490, 22),
            band(t['blue layer'], t['blue left'], t['blue right']),
        ], 1)
        self.dyes = np.stack([
            band(t['cyan peak'], t['cyan left'], t['cyan right']) + t['cyan wrong green'] * band(540, 38) + t['cyan wrong blue'] * band(425, 32),
            band(t['magenta peak'], t['magenta left'], t['magenta right']) + t['magenta wrong blue'] * band(440, 34) + t['magenta wrong red'] * band(660, 40),
            band(t['yellow peak'], t['yellow left'], t['yellow right']) + t['yellow wrong green'] * band(540, 34),
        ], 1)
        # What a dye wrongly absorbs, the coupler it is made from absorbed before. Couplers
        # cancel the crosstalk where dye forms, and are the mask where none does.
        mask = np.zeros_like(self.dyes)
        if masked:
            mask[:, 0] = (t['green mask'] * t['cyan wrong green'] * band(t['green mask peak'], t['green mask left'], t['green mask right'])
                          + t['cyan blue mask'] * t['cyan wrong blue'] * band(430, 32))
            mask[:, 1] = t['blue mask'] * t['magenta wrong blue'] * band(t['blue mask peak'], 34, t['blue mask right'])
        self.dyes = self.dyes - mask
        # Characteristic curves of a neutral exposure, as data sheets draw them: red, green and
        # blue density over the base against decades of light, 0 an 18% grey at the rated speed.
        of_layers = lambda trait: np.array([t[f'{layer} {trait}'] for layer in ('red', 'green', 'blue')])
        slope, toe, full = t['slope'] * of_layers('slope'), t['toe'] + of_layers('toe'), of_layers('full')
        width = t['toe width'] * rng.uniform(.8, 1.25, 3)
        exposure = np.linspace(-6, 4, 501)
        line = slope * width * np.log10(1 + 10 ** ((exposure[:, None] - toe) / width))
        measured = full - .22 * np.log10(1 + 10 ** ((full - line) / .22))
        # The dyes that give those densities.
        curves = np.linalg.solve(self.dyes[STATUS_M], (measured - measured[:1]).T).T
        curves = np.maximum.accumulate(np.maximum(curves - curves[:1], 0), 0)
        if masked:
            self.base = t['base grey'] + mask @ (curves[-1] * t['coupler']) + t['base yellow'] * np.exp((400 - WAVES) / 45)
        else:
            self.base = np.maximum(t['base grey'] + t['base yellow'] + rng.normal(.03, .06) * (550 - WAVES) / 150, .02)
        # Most are balanced for daylight, a few for lamps.
        self.balance_for(illuminant(3200 if rng.random() < .08 else 'D55'))
        self.respond(exposure, curves, t['inhibition'])

    def balance_for(self, light):
        self.reference = light
        self.grey = 0.184 * (light[:, None] * self.sensitivity).sum(0)

    def respond(self, exposure, curves, k):
        """The layers' own curves from those of a neutral. Inter-layer inhibition: the density of
        one layer holds the others back, a neutral's too, so that share comes off first."""
        self.inhibition = np.array([[0, k, k * .55], [k * .8, 0, k * .8], [k * .4, k, 0]])
        own = exposure[:, None] - curves @ self.inhibition.T
        rising = np.arange(len(own)) * 1e-9
        self.curves = [(np.maximum.accumulate(own[:, c] + rising), curves[:, c]) for c in range(3)]

    def exposure_matrix(self, light):
        """Linear sRGB reflectances -> layer exposures (1: an 18% grey), the green layer's held constant."""
        return self.exposure_of(BASIS.T, light)

    def exposure_of(self, reflectances, light):
        power = illuminant(light)
        green = (power * self.sensitivity[:, 1]).sum() / (self.reference * self.sensitivity[:, 1]).sum()
        return reflectances @ (power[:, None] * self.sensitivity) / self.grey / green

    def develop(self, exposure, passes=6):
        log_exposure = np.log10(np.maximum(exposure, 1e-6))
        look_up = lambda x: np.stack([np.interp(x[..., c], *self.curves[c]) for c in range(3)], -1)
        density = look_up(log_exposure)
        for _ in range(passes):
            density = .5 * density + .5 * look_up(log_exposure - density @ self.inhibition.T)
        return density

    def transmittance(self, density):
        return 10 ** -(self.base + density @ self.dyes.T)


def table(path):
    """A rawtoaces-data spectral file as (wavelengths, rows)."""
    with open(os.path.join(CAMERA_DATA, path)) as file:
        main = json.load(file)['spectral_data']['data']['main']
    waves = np.array(sorted(map(float, main)))
    return waves, np.array([main[str(int(w))] for w in waves], float)


CACHE = {}


def camera(name):
    if name not in CACHE:
        waves, rows = table(f'camera/{name}_380_780_5.json')
        response = np.maximum(np.stack([np.interp(WAVES, waves, rows[:, c]) for c in range(3)], 1), 0)
        CACHE[name] = response / response.max()
    return CACHE[name]


def camera_matrix(name):
    """Balanced camera RGB -> linear sRGB, white to white, fitted under D65 as RAW decoders' tables are."""
    key = name + ' matrix'
    if key not in CACHE:
        response, light = camera(name), illuminant('D65')[:, None]
        waves, rows = table('training/training_spectral.json')
        reflectance = np.stack([np.interp(WAVES, waves, column) for column in rows.T], 0)
        raw = reflectance @ (light * response) / (light * response).sum(0)
        rgb = reflectance @ (light * CMF) / (light[:, 0] * CMF[:, 1]).sum() @ XYZ_TO_SRGB.T
        differences = np.stack([raw[:, 0] - raw[:, 1], raw[:, 2] - raw[:, 1]], 1)
        solved = [np.linalg.lstsq(differences, rgb[:, c] - raw[:, 1], rcond=None)[0] for c in range(3)]
        CACHE[key] = np.array([[red, 1 - red - blue, blue] for red, blue in solved])
    return CACHE[key]


def scan(film, density, light, name, *, balance='light', matrix=True, level=0.8, flare=0.004):
    """Densities (..., 3) -> the linear RGB a RAW decoder gives, and that of the bare film base.

    balance: 'light' (white is the scan light), 'auto' (towards the picture's mean) or three gains.
    level: the film base's brightest channel. matrix False: the camera's own colour.
    """
    weights = illuminant(light)[:, None] * camera(name)
    full = weights.sum(0)
    flat = density.reshape(-1, 3)
    raw = np.concatenate([film.transmittance(flat[i:i + 60000]) @ weights for i in range(0, len(flat), 60000)]) / full
    base = (film.transmittance(np.zeros((1, 3))) @ weights / full)[0]
    veil = flare * raw.mean(0)
    raw, base = raw + veil, base + veil
    if isinstance(balance, str):
        mean = raw.mean(0)
        balance = np.ones(3) if balance == 'light' else (mean[1] / mean) ** .6
    raw, base = raw * balance, base * balance
    if matrix:
        raw, base = raw @ camera_matrix(name).T, base @ camera_matrix(name).T
    gain = level / base.max()
    return (raw * gain).reshape(density.shape), base * gain
