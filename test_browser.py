"""Exercise the downloadable file itself with Chromium, real ZIPs and zero HTTP requests."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent

def node(key, parent=None, role=None, text='', **extra):
    msg = None if not role else {'author':{'role':role},'content':{'content_type':'text','parts':[text]},**extra}
    return {'id':key,'parent':parent,'message':msg}

def chat(revised=False):
    mapping = {
        'root':node('root'), 'a':node('a','root','user','去上海的晚班车'),
        'private':node('private','a','user','只给自己看 PRIVATE-123'),
        'answer':node('answer','private','assistant','新安排' if revised else '旧安排'),
        'hide':node('hide','answer','assistant','不可见 SECRET',metadata={'is_visually_hidden_from_conversation':True}),
        'internal':node('internal','hide','assistant','模型推理 INTERNAL',channel='analysis'),
        'oldleaf':node('oldleaf','internal','user','此前分支'),
        'newleaf':node('newleaf','internal','user','当前分支 <img src="https://invalid.example/test">',metadata={'attachments':[{'name':'票.pdf'}]}),
    }
    return {'id':'trip','title':'上海行程','update_time':1800000000+revised,'mapping':mapping,'current_node':'newleaf' if revised else 'oldleaf'}

def zipped(path, first, other=None, compression=ZIP_DEFLATED):
    with ZipFile(path,'w',compression=compression) as z:
        z.writestr('export/conversations-000.json',json.dumps([first],ensure_ascii=False))
        if other is not None:z.writestr('export/conversations-001.json',json.dumps(other,ensure_ascii=False))
        z.writestr('user.json','not conversation data')
        z.writestr('files/sample.bin',b'ignored')

class BrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start()
        cls.browser=cls.pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),
                                           args=['--no-sandbox'],headless=True)
        cls.tmp=tempfile.TemporaryDirectory()
        cls.files=Path(cls.tmp.name)
        other={**chat(),'id':'other','title':'另一个档案','update_time':1600000000}
        zipped(cls.files/'first.zip',chat(),[chat(),other])
        zipped(cls.files/'second.zip',chat(True),compression=ZIP_STORED)
    @classmethod
    def tearDownClass(cls):
        cls.browser.close(); cls.pw.stop(); cls.tmp.cleanup()
    def setUp(self):
        self.ctx=self.browser.new_context(offline=True,accept_downloads=True,locale='zh-CN')
        self.page=self.ctx.new_page();self.errors=[];self.http=[]
        self.page.on('pageerror',lambda err:self.errors.append(str(err)))
        self.ctx.on('request',lambda req:self.http.append(req.url) if req.url.startswith(('http:','https:')) else None)
        self.page.goto((ROOT/'index.html').as_uri())
    def tearDown(self):
        self.ctx.close()
        self.assertEqual(self.errors,[]);self.assertEqual(self.http,[])
    def opened(self,name):
        self.page.locator('#files').set_input_files(self.files/name)
        expect(self.page.locator('#notice')).to_contain_text('已导入')
        expect(self.page.locator('#download')).to_be_enabled()
    def save(self,name):
        with self.page.expect_download() as d:self.page.locator('#download').click()
        dest=self.files/name;d.value.save_as(dest);return dest.read_text(encoding='utf-8')
    def test_zip_search_edit_branch_and_private_omission(self):
        self.opened('first.zip')
        expect(self.page.locator('#count')).to_have_text('2')
        expect(self.page.locator('#notice')).to_contain_text('重复')
        expect(self.page.locator('#messages')).not_to_contain_text('SECRET')
        expect(self.page.locator('#messages')).not_to_contain_text('INTERNAL')
        expect(self.page.locator('#messages')).not_to_contain_text('当前分支')
        self.page.get_by_role('checkbox',name='选择第 2 条消息').uncheck()
        self.page.locator('#note').fill('继续订票')
        first=self.save('carry.md')
        self.assertIn('继续订票',first);self.assertNotIn('PRIVATE-123',first)
        self.page.locator('#files').set_input_files(self.files/'second.zip')
        expect(self.page.locator('#messages')).to_contain_text('新安排')
        self.page.locator('#priorfile').set_input_files(self.files/'carry.md')
        expect(self.page.locator('#priorStatus')).to_contain_text('1 条改写，1 条已离开')
        expect(self.page.locator('#selected')).to_have_text('2 条')
        expect(self.page.get_by_role('checkbox',name='选择第 2 条消息')).not_to_be_checked()
        delta=self.save('delta.md')
        self.assertIn('替换上次',delta);self.assertIn('已失效',delta);self.assertIn('票.pdf',delta)
        self.assertNotIn('PRIVATE-123',delta);self.assertNotIn('> 去上海的晚班车',delta)
        self.assertEqual(self.page.locator('#messages img').count(),0)
        self.page.locator('#priorfile').set_input_files(self.files/'delta.md')
        expect(self.page.locator('#selected')).to_have_text('0 条')
        expect(self.page.locator('#download')).to_be_disabled()
    def test_skipped_edit_stays_unchecked_until_explicitly_included(self):
        self.opened('first.zip')
        self.save('original.md')
        self.page.locator('#files').set_input_files(self.files / 'second.zip')
        expect(self.page.locator('#messages')).to_contain_text('新安排')
        prior = self.page.locator('#priorfile')
        prior.set_input_files(self.files / 'original.md')
        edit = self.page.get_by_role('checkbox', name='选择第 3 条消息')
        expect(self.page.locator('#selected')).to_have_text('2 条')
        edit.uncheck()
        self.assertNotIn('新安排', self.save('skipped.md'))
        prior.set_input_files(self.files / 'skipped.md')
        expect(self.page.locator('#priorStatus')).to_contain_text('0 条已离开')
        expect(edit).not_to_be_checked()
        self.page.locator('#newOnly').click()
        expect(edit).not_to_be_checked()
        expect(self.page.locator('#download')).to_be_disabled()

        # Repeat the handoff and then opt into sending the edit.
        self.page.get_by_role('checkbox', name='选择第 1 条消息').check()
        self.assertNotIn('新安排', self.save('again.md'))
        prior.set_input_files(self.files / 'again.md')
        expect(self.page.locator('#selected')).to_have_text('0 条')
        expect(edit).not_to_be_checked()
        edit.check()
        sent = self.save('accepted.md')
        self.assertIn('新安排', sent)
        self.assertIn('替换上次同编号记录', sent)
        prior.set_input_files(self.files / 'accepted.md')
        expect(self.page.locator('#priorStatus')).to_contain_text('0 条改写')
        expect(self.page.locator('#selected')).to_have_text('0 条')

        # Withdrawing the old version must not unhide the skipped text
        # if the user later switches back to this branch.
        shorter = chat(True)
        shorter['current_node'] = 'private'
        path = self.files / 'shorter.json'
        path.write_text(json.dumps([shorter]), encoding='utf-8')
        self.page.locator('#files').set_input_files(path)
        expect(self.page.locator('.message')).to_have_count(2)
        prior.set_input_files(self.files / 'skipped.md')
        expect(self.page.locator('#priorStatus')).to_contain_text('2 条已离开')
        self.assertIn('已失效', self.save('withdrawn.md'))
        self.page.locator('#files').set_input_files(self.files / 'second.zip')
        expect(self.page.locator('#messages')).to_contain_text('新安排')
        prior.set_input_files(self.files / 'withdrawn.md')
        expect(self.page.locator('#priorStatus')).to_be_visible()
        expect(edit).not_to_be_checked()

    def test_plain_json_and_malformed_import_preserve_last_good_state(self):
        self.opened('first.zip')
        path=self.files/'broken.json';path.write_text('{}');self.page.locator('#files').set_input_files(path)
        expect(self.page.locator('#notice')).to_contain_text('不是对话导出')
        expect(self.page.locator('#title')).to_have_text('上海行程')
        conv=chat(True);conv.pop('current_node')
        path.write_text(json.dumps([conv]));self.page.locator('#files').set_input_files(path)
        expect(self.page.locator('#details')).to_contain_text('最近叶节点')
        self.page.locator('#search').fill('上海的晚班车')
        expect(self.page.locator('.chat')).to_have_count(1)
        self.page.locator('#search').fill('不存在的关键词')
        expect(self.page.locator('.chat')).to_have_count(0)
    def test_search_visible_attachment_names(self):
        conv = chat(True)
        mapping = conv['mapping']
        for key, name in [('newleaf', '车票-FINAL.PDF'), ('oldleaf', '旧票.pdf'), ('hide', '隐藏票.pdf')]:
            mapping[key]['message'].setdefault('metadata', {})['attachments'] = [{'name': name}]
        path = self.files / 'attachments.json'
        path.write_text(json.dumps([conv, {**chat(), 'id': 'another', 'title': '其他对话'}]), encoding='utf-8')
        self.opened(path.name)
        search = self.page.locator('#search')
        for query in ['final.pdf', '旧票.pdf', '车票-FINAL', '隐藏票.pdf', '']:
            search.fill(query)
            expected = 2 if not query else int(query in ['final.pdf', '车票-FINAL'])
            expect(self.page.locator('.chat')).to_have_count(expected)
            if expected == 1:
                expect(self.page.locator('.chat')).to_contain_text('上海行程')

    def test_zip_crc_failure_and_empty_zip(self):
        f=self.files/'damage.zip';zipped(f,chat(),compression=ZIP_STORED)
        b=bytearray(f.read_bytes());idx=b.index(b'1800000000');b[idx]=ord('2');f.write_bytes(b)
        self.page.locator('#files').set_input_files(f)
        expect(self.page.locator('#notice')).to_contain_text('损坏')
        with ZipFile(f,'w') as z:z.writestr('file.txt','hello')
        self.page.locator('#files').set_input_files(f)
        expect(self.page.locator('#notice')).to_contain_text('没有 conversations')

    def test_undated_leaf_uses_latest_dated_ancestor_only_for_inference(self):
        conv = chat(True)
        mapping = conv['mapping']
        mapping['oldleaf']['message']['create_time'] = 100
        mapping['newleaf']['message']['create_time'] = 200
        mapping['empty'] = node('empty', 'newleaf')
        mapping['tail'] = node('tail', 'empty')
        conv.pop('current_node')
        path = self.files / 'undated-leaf.json'
        path.write_text(json.dumps([conv]), encoding='utf-8')
        self.opened(path.name)
        expect(self.page.locator('#details')).to_contain_text('最近叶节点')
        inferred = self.save('inferred.md')
        self.assertIn('当前分支', inferred)
        self.assertNotIn('此前分支', inferred)

        conv['current_node'] = 'oldleaf'
        path.write_text(json.dumps([conv]), encoding='utf-8')
        self.page.locator('#files').set_input_files(path)
        expect(self.page.locator('#messages')).to_contain_text('此前分支')
        expect(self.page.locator('#details')).not_to_contain_text('最近叶节点')
        self.assertNotIn('当前分支', self.save('explicit.md'))
    def test_demo_mobile_preview_clear_and_switch(self):
        self.page.set_viewport_size({'width':390,'height':844})
        self.page.locator('#demo').click()
        expect(self.page.locator('#title')).to_contain_text('苏州')
        self.page.get_by_role('checkbox',name='选择第 2 条消息').uncheck()
        self.page.locator('.chat').nth(1).click();self.page.locator('.chat').nth(0).click()
        expect(self.page.get_by_role('checkbox',name='选择第 2 条消息')).not_to_be_checked()
        self.page.locator('#preview').click();expect(self.page.locator('#dialog')).to_be_visible()
        self.page.locator('#close').click()
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        self.page.locator('#clear').click();expect(self.page.locator('#download')).to_be_disabled()
        self.assertEqual(self.page.evaluate('localStorage.length'),0)

if __name__=='__main__':unittest.main(verbosity=2)
