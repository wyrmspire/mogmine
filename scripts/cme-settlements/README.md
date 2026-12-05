# CME settlement files

These are CME DataMine **Settlements File** exports (`cme.settle.YYYYMMDD.csv`, `.xml`, or `.txt`). The parser accepts the CSV and FIXML shapes used by that dataset and writes lead-month MES/MNQ settlements when the store is configured.

To enable ingestion, apply the proposed settlement migration, create a CME DataMine account with the free Settlements entitlement, and provide the delivery credentials/file to the ingestion job. CME's legacy FTP files were decommissioned; this lane never scrapes cmegroup.com.
