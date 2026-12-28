import os

import pandas as pd

from scripts.periods import FIRST_YEAR, latest_complete_year


def transform_giss_data():
    data_file_path = os.path.join('data', 'raw', 'giss_temp_data.csv')

    giss = pd.read_csv(data_file_path, skiprows=2, header=None)
    giss.columns = ['Year+Month', 'Station', 'Land+Ocean', 'Land_Only', 'Open_Ocean']

    # Extract the year from the 'Year+Month' column (e.g. 1880.04 -> 1880)
    giss['year'] = giss['Year+Month'].astype(str).str[:4].astype(int)
    giss['Land_Only'] = pd.to_numeric(giss['Land_Only'], errors='coerce')

    # Average the land-only anomaly by year, keeping only years with all 12 months
    yearly = giss.groupby('year')['Land_Only'].agg(['mean', 'count'])
    yearly = yearly[yearly['count'] == 12]
    yearly = yearly.loc[FIRST_YEAR:latest_complete_year()]

    result = yearly['mean'].rename('anomaly (deg C)').reset_index()

    output_file_path = os.path.join('data', 'clean', 'giss_anomalies_clean.csv')
    result.to_csv(output_file_path, index=False)
    return result


if __name__ == '__main__':
    transform_giss_data()
