"""NASA GISTEMP global means as monthly series: land only, or land and ocean."""

import os

import numpy as np
import pandas as pd

from scripts.periods import FIRST_YEAR, latest_finished_month, month_count, month_index


def transform_giss_data(column='Land_Only'):
    """column is 'Land_Only' or 'Land+Ocean', two of the columns of NASA's file."""
    data_file_path = os.path.join('data', 'raw', 'giss_temp_data.csv')

    giss = pd.read_csv(data_file_path, skiprows=2, header=None)
    giss.columns = ['Year+Month', 'Station', 'Land+Ocean', 'Land_Only', 'Open_Ocean']

    # The date is the middle of the month as a fraction of the year (1880.04 is January 1880)
    date = pd.to_numeric(giss['Year+Month'], errors='coerce')
    giss = giss[date.notna()]
    date = date[date.notna()]
    year = np.floor(date).astype(int)
    month = np.clip(np.floor((date - year) * 12).astype(int) + 1, 1, 12)
    anomaly = pd.to_numeric(giss[column], errors='coerce')

    series = np.full(month_count(), np.nan)
    last = month_index(*latest_finished_month())
    index = month_index(year, month).to_numpy()
    keep = (index >= 0) & (index <= last) & anomaly.notna().to_numpy()
    series[index[keep]] = anomaly.to_numpy()[keep]

    frame = pd.DataFrame({'year': year[keep], 'month': month[keep], 'anomaly (deg C)': anomaly[keep]})
    frame = frame[frame['year'] >= FIRST_YEAR]
    name = 'giss_monthly_clean.csv' if column == 'Land_Only' else 'giss_land_ocean_monthly_clean.csv'
    frame.to_csv(os.path.join('data', 'clean', name), index=False)
    return series


if __name__ == '__main__':
    transform_giss_data()
