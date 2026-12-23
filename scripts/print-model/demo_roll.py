"""Makes the roll in negative2positive/test-fixtures/roll/: twelve photographs exposed on one
drawn film and scanned with a camera, a little film and the edge of the holder around each.
The pictures of the website and of the app stores show it, and tests open it as a roll.

usage: demo_roll.py <folder of photographs> <output folder> [--width 1600] [--quality 90]

The photographs are in the public domain (CC0), from Wikimedia Commons, "Images from Unsplash":
  wall       Daisy on a wall, by Bruno Nascimento
  tricycle   Damaged(yetChained)RedTrike, by Florian Klauer
  market     Dambulla, Sri Lanka, by Thomas Gamstaetter
  gull       La Jolla, San Diego, United States (WNochbTsuFE), by Jeremy Thomas
  terraces   La Pán Tẩn Agriculture, by Văn Ngọc Tăng
  cafe       Pacey Cupcakes, Ho Chi Minh City, Vietnam, by Han Chau
  ride       Pacific Park - Santa Monica, by Multa Media
  coast      Pacifica, United States (dVmmlHPtEoE), by Nadine Shaabana
  door       Paimpont, France, by Erwan Hesry
  balconies  La Baule 1, by Emmanuel Julliot
  boat       Stahlbrode, Sundhagen, Germany, by Taduuda
The twelfth, street, is the picture inside test-fixtures/negative-sample.jpg.
"""
import argparse
import os

import numpy as np
from PIL import Image

import film_scan as fs
from light_table import APP, developed, photograph, scene_light

STREET = (os.path.join(APP, 'test-fixtures', 'negative-sample.jpg'), (44, 208, 1356, 1076))
ORDER = ['coast', 'boat', 'gull', 'balconies', 'ride', 'street', 'cafe', 'market', 'wall', 'tricycle', 'door', 'terraces']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('photographs')
    parser.add_argument('out')
    parser.add_argument('--width', type=int, default=1600)
    parser.add_argument('--quality', type=int, default=90)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    rng = np.random.default_rng(2)
    film = fs.Film(rng)
    mm = args.width / 39.2  # the scan shows 39.2 x 26.4 mm of a 36 x 24 mm frame
    width, height = args.width, round(26.4 * mm)
    size = (round(36 * mm), round(24 * mm))
    left, top = (width - size[0]) // 2, (height - size[1]) // 2
    for number, name in enumerate(ORDER, 1):
        picture = photograph(*(STREET if name == 'street' else (os.path.join(args.photographs, name + '.jpg'),)), size=size)
        full = np.zeros((height, width, 3))
        full[top:top + size[1], left:left + size[0]] = scene_light(picture, 1.25)
        linear, _ = developed(full, film, rng, rng.normal(.35, .35))
        scan = np.clip(linear / linear.max() * .92, 0, 1)
        holder = round(.45 * mm)
        scan[:holder] = scan[-holder:] = scan[:, :holder] = scan[:, -holder:] = .004
        path = os.path.join(args.out, f'scan-{number:02d}.jpg')
        Image.fromarray((fs.srgb_encode(scan) * 255 + .5).astype(np.uint8)).save(path, quality=args.quality, subsampling=0)
        print(path, os.path.getsize(path) >> 10, 'KB')


if __name__ == '__main__':
    main()
