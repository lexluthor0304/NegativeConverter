"""Downloads the photographs that make_training.py uses as scenes.

usage: fetch_scenes.py [--count 8000]

Takes the first photographs of the Open Images V7 validation set, by id. All of them
are published under CC BY 2.0. Writes $NC_PRINT_DATA/scenes/<id>.jpg, 240 pixels long,
and scenes.csv with every author, licence and page. Running it again fetches what is
missing.
"""
import argparse
import concurrent.futures as futures
import csv
import io
import os
import urllib.request

from PIL import Image

LIST = 'https://storage.googleapis.com/openimages/2018_04/validation/validation-images-with-rotation.csv'
PHOTO = 'https://open-images-dataset.s3.amazonaws.com/validation/{}.jpg'
FOLDER = os.path.join(os.environ['NC_PRINT_DATA'], 'scenes')
SIZE = 240


def read(address):
    with urllib.request.urlopen(address, timeout=40) as answer:
        return answer.read()


def fetch(row):
    path = os.path.join(FOLDER, row['ImageID'] + '.jpg')
    if os.path.exists(path):
        return True
    try:
        image = Image.open(io.BytesIO(read(PHOTO.format(row['ImageID']))))
        image.draft('RGB', (SIZE * 2, SIZE * 2))
        image = image.convert('RGB')
        image.thumbnail((SIZE, SIZE), Image.BOX)
        image.save(path + '.part', 'JPEG', quality=95)
        os.replace(path + '.part', path)
        return True
    except Exception:
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--count', type=int, default=8000)
    count = parser.parse_args().count
    os.makedirs(FOLDER, exist_ok=True)
    listing = os.path.join(os.environ['NC_PRINT_DATA'], 'open-images-validation.csv')
    if not os.path.exists(listing):
        with open(listing, 'wb') as file:
            file.write(read(LIST))
    with open(listing, newline='', encoding='utf-8') as file:
        rows = sorted(csv.DictReader(file), key=lambda row: row['ImageID'])[:count]
    with futures.ThreadPoolExecutor(24) as pool:
        done = sum(pool.map(fetch, rows))
    with open(os.path.join(os.environ['NC_PRINT_DATA'], 'scenes.csv'), 'w', newline='', encoding='utf-8') as file:
        out = csv.writer(file)
        out.writerow(['id', 'author', 'licence', 'page'])
        out.writerows([row['ImageID'], row['Author'], row['License'], row['OriginalLandingURL']] for row in rows)
    print(done, 'of', len(rows), 'scenes in', FOLDER)


main()
