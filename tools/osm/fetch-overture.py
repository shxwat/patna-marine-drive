# Overture Maps buildings (ODbL / CDLA-Permissive-2.0 by source; see attribution) for a bbox, as JSON rows.
#   python -m venv .venv && .venv/bin/pip install duckdb
#   .venv/bin/python tools/osm/fetch-overture.py 25.53 85.03 25.70 85.31 tools/osm/cache/overture-buildings.json
# Each row keeps its Overture id, its sources (OpenStreetMap, Google Open Buildings, Microsoft ML Buildings),
# and any recorded height / floor count, so the bake can tell surveyed values from estimates.
import duckdb,json,sys
S,W,N,E=map(float,sys.argv[1:5]); out=sys.argv[5]
con=duckdb.connect(); con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
q=f"""
SELECT id, ST_AsGeoJSON(geometry) g, height, num_floors, names.primary AS name, class, subtype,
  [s.dataset for s in sources] AS ds, [s.property for s in sources] AS prop
FROM read_parquet('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*', hive_partitioning=1)
WHERE bbox.xmin < {E} AND bbox.xmax > {W} AND bbox.ymin < {N} AND bbox.ymax > {S}
"""
rows=con.execute(q).fetchall()
json.dump([dict(id=r[0],g=json.loads(r[1]),h=r[2],lv=r[3],name=r[4],cls=r[5],sub=r[6],ds=r[7],prop=r[8]) for r in rows],open(out,'w'))
print(len(rows))
