"""The UK records (global and each hemisphere) as monthly series: CRUTEM5 for the land, HadCRUT5 for land and ocean."""

import os

import numpy as np
import pandas as pd

from scripts.periods import FIRST_YEAR, latest_finished_month, month_count, month_index

MISSING = -9.999
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

# Region id on the site -> the file raw_data_extract saves for it
FILES = {
    'global': 'crutem_gl.txt', 'nh': 'crutem_nh.txt', 'sh': 'crutem_sh.txt',
    'combined': 'hadcrut_gl.txt', 'combined_nh': 'hadcrut_nh.txt', 'combined_sh': 'hadcrut_sh.txt',
}


def transform_crutem_data(region='global'):
    data_file_path = os.path.join('data', 'raw', FILES[region])
    crutem = pd.read_csv(data_file_path, header=None)

    # Separate columns by whitespace
    crutem = crutem[0].str.split(expand=True)

    # Rows alternate: anomalies for a year, then that year's coverage percentages
    crutem = crutem.iloc[0::2]
    crutem.columns = ['year'] + MONTHS + ['annual']
    crutem = crutem.apply(pd.to_numeric)
    crutem = crutem[crutem['year'] >= FIRST_YEAR]

    series = np.full(month_count(), np.nan)
    last = month_index(*latest_finished_month())
    rows = []
    for _, row in crutem.iterrows():
        for month, name in enumerate(MONTHS, start=1):
            index = month_index(int(row['year']), month)
            if row[name] == MISSING or index > last:
                continue
            series[index] = row[name]
            rows.append((int(row['year']), month, row[name]))

    frame = pd.DataFrame(rows, columns=['year', 'month', 'anomaly (deg C)'])
    record = FILES[region].split('_')[0]
    frame.to_csv(os.path.join('data', 'clean', f'{record}_{region}_monthly_clean.csv'), index=False)
    return series


if __name__ == '__main__':
    for region_id in FILES:
        transform_crutem_data(region_id)
