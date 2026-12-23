// Public index pages are searched locally. No book text is bundled.
function index(name,site,sample,bookList,chapterList,content,search={},toc={}){
  return {bookSourceName:name,bookSourceUrl:site,sample,indexSearch:true,searchUrl:site,
    ruleSearch:{bookList,name:'text',bookUrl:'href',...search},
    ruleToc:{chapterList,chapterName:'text',chapterUrl:'href',...toc},
    ruleContent:{content}};
}

export const picks=[
  {
    bookSourceName:'笔趣阁 · bqquge',bookSourceUrl:'https://www.bqquge.org/',sample:'诡秘之主',
    searchUrl:'/so/{{key}}',
    ruleSearch:{bookList:'.itemtxt',name:'h3 a@text',bookUrl:'h3 a@href',author:'a[href^="/zuozhe/"]@text##^作者：'},
    ruleToc:{chapterList:'#list li a',chapterName:'text##^\\d+\\.',chapterUrl:'href'},
    ruleContent:{content:'.con p@html',nextContentUrl:'.prenext a:contains(下一页)@href'}
  },
  {
    ...index('17K 小说网','https://www.17k.com/','炼个丹','h3 a[href*="/book/"],a[href*="/book/"][title]',
      'dd a[href^="/chapter/"]','.readAreaBox .p p@html',{name:'title||text'}),
    ruleBookInfo:{name:'h1 a@text',tocUrl:'h1 a@href'}
  },
  {
    bookSourceName:'速读谷',bookSourceUrl:'https://www.sudugu.cc/',sample:'诡秘之主',
    searchUrl:'/modules/article/search.php?searchkey={{key}}&action=login&searchtype=articlename',
    ruleSearch:{bookList:'#fengtui .itemtxt',name:'h3 a@text',bookUrl:'h3 a@href',author:'li.0@text##^作者：'},
    ruleToc:{chapterList:'#list li a',chapterName:'text',chapterUrl:'href'},
    ruleContent:{content:'.con@html',nextContentUrl:'.prenext a:contains(下一页)@href'}
  },
  index('中国古典文学','https://www.zggdwx.com/','三国演义','.book-card[href]','.catalog-container .item[href]',
    '.content.mdui-prose p@html',{name:'.title@text',author:'.author@text'}),
  index('国学梦','https://www.guoxuemeng.com/guoxue/','三国演义','dd a[href*="/guoxue/"]',
    '.gxllist4 li a[href$=".html"]','.lacontent p@html'),
  index('古文岛','https://www.guwendao.net/guwen/','论语','a[href^="/guwen/book_"]','.bookcont a[href*="bookv_"]','.contson@html'),
  index('古诗集','https://www.gushiji.org/guwen','论语','.m-dot-list-2 a[href^="/guwen/b"]',
    '.plist a[href^="/guwen/"]','.m-article-cn.0@html',{name:'text##^[^《]*《|》',author:'em@text'}),
  index('中华典藏','https://www.diancang.xyz/','西游记','.list-group-item a[title]','#booklist a[href]','#content p@html')
];
export const sampleFor=source=>picks.find(s=>s.bookSourceUrl===source.url)?.sample||'三国演义';
