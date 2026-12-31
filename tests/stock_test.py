"""Offline publication checks. All input listings are synthetic."""
from pathlib import Path
import json
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import stock


class InventoryTest(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        (self.root/"pages").mkdir()
        row=dict(itemId=42,title="Album",artist="Various",stockQuantity=1,price=18.9,
                 catalogAvailability="PHYSICAL",tracks=[["A2: Hard","Korps",[]]],catno="TEST")
        (self.root/"pages/1.json").write_text(json.dumps([row,row,dict(row,itemId=50,title="Album CD")]))
        self.dest=self.root/'output'

    @staticmethod
    def inventory(url,token):
        seller=url.split("/users/")[1].split('/')[0]
        row=dict(id=42,release=dict(id=777,title="Album",artist="Test",format='12"',catalog_number="TEST"),
                 seller=dict(username=seller),price=dict(value=17,currency="EUR"),status="For Sale")
        return json.dumps(dict(pagination=dict(page=1,pages=1),listings=[row,dict(row,id=100,release=dict(row['release'],format="CD"))]))

    def test_build(self):
        with patch.object(stock,'fetch',self.inventory),patch.object(stock.time,'sleep'):
            stock.inventories(self.root,"test")
        rows=list(stock.offers(self.root))
        self.assertEqual(len(rows),7)
        self.assertEqual(rows[0][-1],['Hard Korps'])
        self.assertTrue(all(r[2]==777 for r in rows[1:]))
        stock.build(self.root,'2026-12-29',full=True,dest=self.dest)
        manifest=(self.dest/'index.json').read_bytes()
        (self.root/'inventory/nut_records_1.json').unlink()
        with self.assertRaisesRegex(ValueError,'Missing shop'):
            stock.build(self.root,'2026-12-30',full=True,dest=self.dest)
        self.assertEqual(manifest,(self.dest/'index.json').read_bytes())

    def test_missing_page_stops_update(self):
        data=json.dumps(dict(pagination=dict(page=2,pages=2),listings=[{}]))
        with patch.object(stock,'fetch',return_value=data),patch.object(stock.time,'sleep'):
            with self.assertRaisesRegex(ValueError,'Incomplete'):
                stock.inventories(self.root,'test')
