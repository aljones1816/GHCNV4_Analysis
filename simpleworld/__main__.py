"""Build Simple World.

    python3 -m simpleworld                    build the site's files (public/data/simpleworld*.json)
    python3 -m simpleworld --validate 8       also test every scenario with 8 seeds each (several minutes)
    python3 -m simpleworld --scenario flat    print how the records of one scenario did, and write nothing
    python3 -m simpleworld --tables DIR       write a scenario as CSV tables (with --scenario and --seed if given)
"""

import argparse
import warnings

from simpleworld.config import SCENARIOS, scenario
from simpleworld.export import build_site_files, validate, write_tables
from simpleworld.reconstruct import reconstruct
from simpleworld.world import build


def describe(world, results):
    print(f"{world.config['title']} ({world.config['name']}, seed {world.config['seed']}, fingerprint {world.fingerprint})")
    print(f"  {len(world.stations)} stations, {results['stations_used']} with a reference period; "
          f"{len(world.stations.events)} changes at stations, {len(results['breaks'])} steps removed")
    print('  record                 against  from   rmse    bias   trend  (true)   deg C, trend per century')
    for name, score in results['scores'].items():
        if score:
            against = results['against'].get(name, 'planet')
            print(f"  {name:22s} {against:7s} {score['first_year']:4d}  {score['rmse']:.3f}  {score['bias']:+.3f}  "
                  f"{score['trend_c_per_century']:+.2f}  ({score['true_trend_c_per_century']:+.2f})")


def main():
    parser = argparse.ArgumentParser(description='Build Simple World', epilog=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--scenario', choices=list(SCENARIOS))
    parser.add_argument('--seed', type=int)
    parser.add_argument('--tables', metavar='DIR')
    parser.add_argument('--validate', type=int, metavar='SEEDS')
    args = parser.parse_args()
    warnings.simplefilter('ignore', RuntimeWarning)      # means of months in which no station reported

    if args.scenario or args.tables or args.seed is not None:
        world = build(scenario(args.scenario or 'canonical', args.seed))
        results = reconstruct(world)
        describe(world, results)
        if args.tables:
            print(f'Wrote tables to {write_tables(world, results, args.tables)}')
        return
    print('Building Simple World...')
    for path in build_site_files():
        print(f'Wrote {path}')
    if args.validate:
        print(f'Testing every scenario with {args.validate} seeds...')
        print(f'Wrote {validate(range(1, args.validate + 1))}')


if __name__ == '__main__':
    main()
