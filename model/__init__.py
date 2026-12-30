"""Simple World: a small synthetic planet with a known climate and an imperfect observing network.

The package is laid out in the order the data flow:

    config        the geography, stations, scenarios and every tunable number
    geometry      the sphere: cell areas, the land mask, great-circle distance
    field         the known climate (land air temperature and sea surface temperature)
    observations  what the stations and ocean sites recorded
    reconstruct   the estimate made from those records alone
    validate      the estimate compared with the known climate
    build         writes the files the website reads, the manifest and the report

Nothing in reconstruct reads the field. The known climate enters only in
validate and in the "truth" entries of the published files, after the
estimates have been made.
"""

MODEL_VERSION = '1.2.0'
