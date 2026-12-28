import os

import pandas as pd

from scripts.periods import FIRST_YEAR, latest_complete_year

MISSING = -9.999
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def transform_crutem_data():
    data_file_path = os.path.join('data', 'raw', 'crutem_temp_data.txt')
    crutem = pd.read_csv(data_file_path, header=None)

    # Separate columns by whitespace
    crutem = crutem[0].str.split(expand=True)

    # Rows alternate: anomalies for a year, then that year's coverage percentages
    crutem = crutem.iloc[0::2]
    crutem.columns = ['year'] + MONTHS + ['anomaly (deg C)']
    crutem = crutem.apply(pd.to_numeric)

    # The annual column of an unfinished year is a part-year mean, so keep
    # only years where every month has a value
    complete = (crutem[MONTHS] != MISSING).all(axis=1) & (crutem['anomaly (deg C)'] != MISSING)
    crutem = crutem[complete]

    crutem = crutem[['year', 'anomaly (deg C)']]
    crutem = crutem.loc[crutem['year'].between(FIRST_YEAR, latest_complete_year())]

    output_file_path = os.path.join('data', 'clean', 'crutem_anomalies_clean.csv')
    crutem.to_csv(output_file_path, index=False)
    return crutem.reset_index(drop=True)


if __name__ == '__main__':
    transform_crutem_data()
