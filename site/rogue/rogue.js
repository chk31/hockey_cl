/* ================= ローグライク版（/rogue/）=================
   公開時に tools/build_rogue.py が本体 index.html をコピーし、本体のスクリプトの { … } の内側の最後にこのファイルを埋め込んで rogue/index.html を作る。
   なので本体の let/const（P・puck・BOSS など）をそのまま読み書きでき、本体の関数（goal / update / pdown / drawAll / parryStart / give）を包み直せる。
   流れ：タイトル → [戦1 ザコ] → 3枚から1枚 → [戦2 強敵] → 3枚から1枚 → [戦3 ボス NULL] → 3枚から1枚 → エンドレス。負けたらその場で終わり。
   エンドレス：[ザコ] → [強敵] → 3枚から1枚 を1周として繰り返す。1周ごとに CPU の数値が少し上がり、敵の強化の数が1つ増える。
   敵は HP 制（ザコ100・強敵180・NULL 600、エンドレスで増加）、プレイヤーはライフ7（敵のゴールで −1）。詳しくは docs/ROGUE_SCORE.md。
   開発者用サンドボックス：左上の SB ボタン。プレイ中でも状態を変えられる。 */
(function(){
'use strict';
const RG={
  hp:3,                                   // 各試合の HP（RULE.win）
  boss:{hp:3,lives:3,ph2:2,ph3:1},        // ボス：本体側の HP は3段階（2で第2段階、1で最終段階。実際の HP は RUN.hp）。lives は本体側の値で、実際のライフは RUN.life
  noItems:true,                           // ザコ・強敵はアイテム箱を使わない（技の物だけ）
  jumpT:10,chargeT:15,blockCD:15,tele:.8, // 強敵の技：ジャンプ台の間隔・スーパーシュートの間隔・バンパーを置き直すまで・前兆の時間
  rush:{cd:9,t:2.2,reach:260,boost:1.3},  // RUSHER：間隔・突っ込む秒・中央線を越える幅・速さ（v1.83〜）
  snipe:{cd:8,tele:1.1,v:640},            // SNIPER：間隔・狙う時間（予告線）・球の速さ
  steal:{cd:10,t:2.6,reach:120,stun:1.5,safe:1}, // THIEF：間隔・盗むまでの秒・前に出る幅・当てたときのスタン・箱を取ったときのひるみ
  blockHP:3,
  infMe:false,infEnemy:false,             // 開発者メニュー：HP 無限（点を取られても減らない）
  parStun:.3,                             // パリィの時間停止が終わったあと、敵が動けない時間（秒）
  /* 戦力ポイント：試合ごとの予算 B を「基礎の動き d・強化パーク・技・技の強化」に割り振って敵を組み立てる（docs/ROGUE.md）。
     d は CPU の動きの強さ（0＝よわい、1＝ふつう、2＝つよい の数値を混ぜる）。強さの表示＝pow.base×pow.r^P（P＝使った戦力ポイント、上限 bud.max で 10000） */
  cost:{hp:2,d:10,hard:3,big:3,wide:4,life:1,jumper:3,blocker:4,charger:5,rusher:4,sniper:5,thief:3,up:1}, // d は 1.0 あたり
  cap:{hard:4,big:3,wide:3,life:3,up:3,hpUp:3},                                     // 敵のパークの Lv・技の強化の上限
  bud:{z:4,e0:6,e:5,max:60},          // 予算：ザコ＝z×周回、強敵＝e0＋e×周回、上限 max
  pow:{base:50,r:1.0923},             // 強さの表示（P=0 で 50、P=60 で 10000）
  nullP:25,                           // ボス NULL の戦力（固定）
  zakoD:.7,eliteD:[.4,.6],            // 基礎の動きに使う割合：ザコは 70% 以上、強敵は技を引いた残りの 40〜60%
  malletK:.9,                         // 敵味方どちらもマレットの最高速の倍率（v1.69〜）
  dFull:13,dSpan:26,                  // CPU の動きの強さ d の曲線：d＝試合の番号÷dFull（最初のザコ=0、6周目の強敵=13 で「ふつう」）、そのあとは dSpan 試合で「つよい」まで
  dura:{base:300,exp:.6,stun:4},      // 敵のマレットの耐久力＝base×(戦力ポイントの強さ÷50)^exp。受けた C の合計が超えると stun 秒スタンして 0 に戻る
  curve:.6,                           // カーブ球：Lv1 の曲がる強さ（rad/秒）
  rareP:.08,                          // ふつうの報酬の1枚が（同じ系統の）レアパークになる確率
  jumpW:[0,5,8,11,14],                // ジャンプ台の出やすさ（ほかのアイテムは5）：パークの Lv ごと。Lv0＝出ない
  homing:2.4,                         // パリィホーミング：1秒に曲がる角度（ラジアン）×Lv
  homeT:3,                            // パリィホーミング Lv2 以上：敵やアイテムで跳ね返ったあとも続く時間（秒、自分が触るか点が入ると終わる）
};
const STAGES=[{k:'zako',n:'DRONE'},{k:'elite',n:''},{k:'boss',n:'NULL'}];
/* 数値のくせ（コスト0の入れ替え） */
const QUIRK={speed:{n:'スピード型',f:L=>{L.sp*=1.2;L.err*=1.3}},prec:{n:'精密型',f:L=>{L.err*=.6;L.sp*=.85}},
  power:{n:'強打型',f:L=>{L.pw+=.2;L.tr=Math.max(0,L.tr-.1)}},guard:{n:'守備型',f:L=>{L.tr=Math.min(1,L.tr+.15);L.re*=.9;L.pw=Math.max(.8,L.pw-.1)}}};
const SKILL_PREF={jumper:['hard','life'],blocker:['big'],charger:['hard'],rusher:['hard'],sniper:['hard'],thief:['big']},SKILL_QUIRK={jumper:'speed',blocker:'guard',charger:'power',rusher:'speed',sniper:'prec',thief:'speed'};
const SKILLS={
  jumper:{n:'JUMPER',d:'ジャンプ台を自分の陣地に置く',c:'#ff3366'}, // JUMPER のジャンプ台は色違い（向きなし＝本体と同じ性能）
  blocker:{n:'BLOCKER',d:'ゴールの前にかたいバンパー',c:IT.bumper.c},
  charger:{n:'CHARGER',d:'ときどきスーパーシュート',c:AURA},
  // v1.83〜：攻めてくる・その攻めに隙がある強敵（NULL の技の予習）
  rusher:{n:'RUSHER',d:'中央線を越えて突っ込んでくる',c:'#ff8800'},
  sniper:{n:'SNIPER',d:'狙いを定めて高速シュート',c:'#00e5ff'},
  thief:{n:'THIEF',d:'アイテム箱を盗みに来る',c:'#c0ff33'},
};
/* 二つ名（v1.83〜）：技の強化（E.up 1〜3）を名前で見せる */
const EPI={jumper:['跳ねる','踊る','天翔ける'],blocker:['堅い','鉄壁の','不落の'],charger:['溜める','滾る','雷鳴の'],rusher:['荒ぶる','猛進の','暴走の'],sniper:['冷徹な','必中の','魔弾の'],thief:['すばやい','怪盗','大怪盗']};
const epiOf=()=>{const k=RUN.skills[0],u=UP();return k&&u&&EPI[k]?EPI[k][Math.min(u,3)-1]:''};
const enemyName=()=>{const e=RUN.enemy;if(!e)return STAGES[RUN.stage].n;const ep=epiOf();return (ep?ep+' ':'')+e.n};
/* パッシブ（自分だけ）。apply はマッチ開始時に P[0] などへ書き込む */
const PASS={
  // st＝ステータスアップ系：重ねがけできる（n＝重ねた数。同じカードをもう一度取ると Lv が上がり、枠は使わない）
  hard:{n:'ハードショット',d:['打ったパックが','12% 速くなる'],ic:'H',c:'#ff5555',st:1,ap:(p,n)=>{p.hm=1+.12*n}},
  big:{n:'ビッグマレット',d:['マレットが','25% 大きくなる'],ic:'B',c:'#ffaa00',st:1,ap:(p,n)=>{p.mr=MR*(1+.25*n)}},
  wide:{n:'ワイドゴール',d:['相手のゴールが','左右に20ずつ広い'],ic:'W',c:'#55ff55',st:1,ap:(p,n)=>{const w=Math.min(20*n,WSEG-RC);if(p.i===0)WB.t=w;else WB.bl=WB.br=w}}, // 敵が持つと自分のゴールが広がる
  box:{n:'箱の常連',d:['アイテム箱が','35% 早く出る'],ic:'?',c:YEL,st:1,ap:(p,n)=>{p.boxK=Math.pow(.65,n)}},
  life:{n:'長持ち',d:['置いた物が','60% 長く残る'],ic:'L',c:'#00ffff',st:1,ap:(p,n)=>{p.lifeK=1+.6*n}},
  fav:{n:'ひいき',d:['','がよく出る（3倍）'],ic:'F',c:'#ff88ff',ap:()=>{}}, // 出やすさは applyMods でまとめて計算
  gosen:{n:'後の先',d:['パリィに成功すると','アイテム箱がすぐ出る'],ic:'P',c:'#3399ff',ap:()=>{}},
  giri:{n:'ギリギリ王',d:['パリィの受付が半分','成功すると次のダメージ×2'],ic:'G',c:'#ff0055',ap:p=>{p.parK=.5}},
  zan:{n:'残心',d:['パリィ後の敵のスタンが','0.2秒長くなる'],ic:'Z',c:'#aaaaff',st:1,ap:()=>{}},
  tsuki:{n:'つらぬき',d:['パリィで返した球に','当たった敵が0.3秒スタン'],ic:'T',c:'#ff8800',st:1,ap:()=>{}},
  jump:{n:'ジャンプ台',d:['ジャンプ台が出るようになる','重ねるほど出やすい'],ic:'J',c:IT.jump.c,st:1,ap:()=>{}}, // ローグ版のジャンプ台はこのパークを取るまで出ない
  // rare＝レアパーク：ふつうの報酬では1枚ごとに RG.rareP の確率で出る。ボスのあとはレア1つか、ランダム2つのどちらか
  homing:{n:'パリィホーミング',d:['パリィで返した球が','相手のゴールへ曲がる','Lv2〜 跳ね返っても'],ic:'@',c:'#ff66ff',st:1,rare:1,ap:()=>{}},
  slot:{n:'アイテム枠 +1',d:['アイテム欄が','3つになる'],ic:'+',c:'#ffffff',rare:1,ap:()=>{}},
  // ---- チャクラ（得点）系：効果は得点計算の中で参照する（k＝plus：＋C／mult：×倍率／trick：トリック／act：発動。報酬の1枚は plus か mult から出す）----
  smashp:{n:'スマッシュ職人',d:['スマッシュの','Cが上がる'],ic:'S',c:'#ff3366',st:1,k:'plus',ap:()=>{}},
  sokoage:{n:'底上げ',d:['すべての当たりの','Cが上がる'],ic:'底',c:'#ffcc99',st:1,k:'plus',ap:()=>{}},
  jumpm:{n:'置物職人',d:['自分の置物全部の','Cが上がる'],ic:'U',c:'#ffaa00',st:1,k:'mult',ap:()=>{}},
  gyaku:{n:'逆境の気',d:['ライフ3以下の','とき C が上がる'],ic:'X',c:'#ff6644',st:1,k:'plus',ap:()=>{}},
  chiku:{n:'蓄気',d:['自陣で持つ間','Cがたまる'],ic:'C',c:'#55ddaa',st:1,k:'plus',ap:()=>{}},
  counter:{n:'反撃の型',d:['パリィのCが','大きく伸びる'],ic:'R',c:'#3399ff',st:1,k:'mult',ap:()=>{}},
  shiden:{n:'紫電',d:['Cが紫のとき','ダメージが大きくなる'],ic:'D',c:'#c050ff',st:1,k:'mult',ap:()=>{}},
  bankm:{n:'バンク名人',d:['バンクゴールの','トリックが増える'],ic:'K',c:'#00ffff',st:1,k:'trick',ap:()=>{}},
  postm:{n:'ポスト狙い',d:['ポストゴールの','トリックが増える'],ic:'O',c:'#ffffff',st:1,k:'trick',ap:()=>{}},
  sokko:{n:'速攻',d:['3往復以内の','ゴールにトリック'],ic:'V',c:'#ffee44',st:1,k:'trick',ap:()=>{}},
  nagaki:{n:'長期戦',d:['ラリー倍率の上限↑','5往復未満は×0.85'],ic:'N',c:'#88aaff',st:1,k:'trick',ap:()=>{}},
  togi:{n:'研ぎ澄まし',d:['Cが白以上で球が速く','敵のバンパーを貫く'],ic:'I',c:'#dddddd',st:1,k:'act',ap:()=>{}},
  namak:{n:'なまくら返し',d:['赤〜橙でゴールすると','次の打撃のCが上がる'],ic:'Q',c:'#ff9a1a',st:1,k:'plus',ap:()=>{}},
  kasane:{n:'気の重ね',d:['パリィでCを足す','ふつうの打撃は半分'],ic:'A',c:'#66ccff',st:1,k:'plus',ap:()=>{}},
  renge:{n:'連撃',d:['触るたびに','Cが重なっていく'],ic:'E',c:'#ff7788',st:1,k:'plus',ap:()=>{}},
  kyuki:{n:'吸気',d:['敵HPの半分以上を','1本で削るとライフ+1'],ic:'Y',c:'#ff88aa',k:'act',ap:()=>{}},
  yoin:{n:'余韻',d:['ゴールのCの一部を','次のパックへ持ち越す'],ic:'M',c:'#ffccff',st:1,rare:1,k:'plus',ap:()=>{}},
  kaihou:{n:'チャクラ解放',d:['C が下がらない','紫の先に虹（×1.3）'],ic:'#',c:'#ff66ff',rare:1,k:'plus',ap:()=>{}},
  amp:{n:'増幅',d:['すべてのダメージが','倍になっていく'],ic:'%',c:'#ffee88',st:1,rare:1,k:'mult',ap:()=>{}},
  shinshoku:{n:'侵食',d:['ブレイクしない代わりに','当てるたび微ダメージ'],ic:'W',c:'#8aff5a',st:1,rare:1,k:'mult',ap:()=>{}},
  juugeki:{n:'重撃',d:['敵の耐久を','早く削る'],ic:'G',c:'#6a8dff',st:1,k:'act',ap:()=>{}},
  hahen:{n:'破片',d:['ブレイクの瞬間','追加ダメージ'],ic:'H',c:'#f368e0',st:1,k:'act',ap:()=>{}},
  // ---- 成長（v1.85〜）：ゲームが進むほど伸びる決め球 ----
  nenrin:{n:'年輪',d:['周回するたびに','全ダメージが伸びる'],ic:'年',c:'#d9a05b',st:1,k:'mult',ap:()=>{}},
  tanren:{n:'鍛錬',d:['スマッシュを打つたび','スマッシュの C が育つ'],ic:'鍛',c:'#ff5577',st:1,k:'plus',ap:()=>{}},
  mikiri:{n:'見切り',d:['パリィするたび','パリィの C が育つ'],ic:'見',c:'#4aa8ff',st:1,k:'plus',ap:()=>{}},
  // ---- 崩し（v1.81〜）：強い CPU から点を取るための、敵の動きを鈍らせる・球を読みにくくするパーク ----
  iatsu:{n:'威圧',d:['敵のマレットが','8% 遅くなる'],ic:'威',c:'#9a7dff',st:1,k:'brk',ap:()=>{}},
  mekura:{n:'目くらまし',d:['敵の反応が','10% 遅れる'],ic:'目',c:'#7fd3ff',st:1,k:'brk',ap:()=>{}},
  yugami:{n:'ゆがみ',d:['敵の狙いが','15% ずれる'],ic:'歪',c:'#c08aff',st:1,k:'brk',ap:()=>{}},
  jitan:{n:'時短爆発',d:['敵の陣地で持てる','時間が 0.5秒 短い'],ic:'爆',c:'#ff6a3a',st:1,k:'brk',ap:()=>{}},
  curve:{n:'カーブ球',d:['自分が打った球が','相手のゴールへ曲がる'],ic:'曲',c:'#5affd0',st:1,k:'brk',ap:()=>{}},
  kankyu:{n:'緩急',d:['自分の球が真ん中を','越えると 12% 加速'],ic:'緩',c:'#ffd35a',st:1,k:'brk',ap:()=>{}},
  brkext:{n:'ブレイク延長',d:['GUARD BREAK の','スタンが 1秒 長い'],ic:'延',c:'#66ccff',st:1,k:'brk',ap:()=>{}},
};
const PKEYS=Object.keys(PASS),MAXP=99; // パークの数の制限はなし（v1.65〜）
/* ---- 報酬の系統（v1.81〜）：決め球＝決まったときのダメージを伸ばす／崩し＝強い CPU から点を取る・動きを止める／支え＝ライフ・アイテム・守り ---- */
const LANES={fin:{n:'決め球',c:'#ff4466'},brk:{n:'崩し',c:'#3aa0ff'},sup:{n:'支え',c:'#44dd77'}},LORDER=['fin','brk','sup'];
const LANE_OF={};
for(const k of ['smashp','sokoage','jumpm','gyaku','chiku','counter','shiden','bankm','postm','sokko','nagaki','namak','kasane','renge','giri','amp','kaihou','yoin','nenrin','tanren','mikiri'])LANE_OF[k]='fin';
for(const k of ['hard','wide','zan','tsuki','juugeki','hahen','togi','homing','shinshoku','iatsu','mekura','yugami','jitan','curve','kankyu','brkext'])LANE_OF[k]='brk';
for(const k of ['big','box','life','fav','gosen','kyuki','jump','slot'])LANE_OF[k]='sup';
const laneOf=k=>LANE_OF[k]||'sup';
/* 相性：持っているパークと組み合わせが決まる物は出やすさ ×2・カードに★（片方向に書けば両方向） */
const SYN={};
[['tanren','smashp'],['mikiri','counter'],['nenrin','amp'],['nenrin','nagaki'],['tanren','hard'],['mikiri','zan'],
 ['smashp','shiden'],['smashp','sokoage'],['smashp','togi'],['smashp','renge'],['smashp','amp'],
 ['counter','shiden'],['counter','kasane'],['counter','zan'],['counter','tsuki'],['counter','homing'],['counter','giri'],['counter','sokoage'],
 ['jumpm','jump'],['jumpm','box'],['jumpm','life'],['jumpm','fav'],['jumpm','slot'],['jumpm','shiden'],
 ['shiden','sokoage'],['shiden','kaihou'],['kasane','shiden'],['bankm','postm'],['bankm','curve'],['postm','wide'],['sokko','hard'],['nagaki','zan'],
 ['zan','tsuki'],['zan','brkext'],['juugeki','hahen'],['juugeki','brkext'],['hahen','brkext'],
 ['iatsu','mekura'],['iatsu','yugami'],['mekura','yugami'],['jitan','iatsu'],['jitan','chiku'],
 ['curve','hard'],['kankyu','hard'],['kankyu','curve'],['hard','wide'],['box','fav'],['box','slot'],['box','gosen'],['gosen','zan'],['kyuki','gyaku'],['big','gyaku']
].forEach(([a,b])=>{(SYN[a]=SYN[a]||[]).push(b);(SYN[b]=SYN[b]||[]).push(a)});
const synWith=k=>(SYN[k]||[]).find(q=>RUN.pass.includes(q));
const EASY_BRK=['wide','hard','iatsu','mekura','yugami','jitan','brkext']; // 最初の報酬2回は、崩しの枠に分かりやすい物を出しやすく
/* カードに出す「取ると何が変わるか」の数字（Lv ごと） */
const NUMS={smashp:['スマッシュの C',n=>Math.round(SC.c.smash*mAt(n))],counter:['パリィの C',n=>Math.round(SC.c.parry*mAt(n))],jumpm:['加速床の C',n=>Math.round(SC.c.boost*mAt(n))],
  nenrin:['次の周回の全ダメージ',n=>'×'+nenK(n,(RUN.loop||0)+1).toFixed(1)],tanren:['スマッシュ1回ごとの C',n=>'+'+SC.grow.tan*n],mikiri:['パリィ1回ごとの C',n=>'+'+SC.grow.mik*n],
  shiden:['紫のときの倍率',n=>'×'+mAt(n)],amp:['全ダメージ',n=>'×'+mAt(n)],sokoage:['当たりの C',n=>'+'+Math.round(6*n*fk())],gyaku:['ライフ3以下の C',n=>'+'+Math.round(10*n*fk())],chiku:['1秒ごとの C',n=>'+'+Math.round(8*n*fk())],
  namak:['次の打撃の C',n=>'+'+Math.round(30*n*fk())],renge:['触るたびの C',n=>'+'+Math.round(4*n*fk())],kasane:['パリィの加算',n=>'×'+Math.pow(1.2,n-1).toFixed(2)],
  bankm:['バンクのトリック',n=>'+'+(SC.tr.bank+.2*n).toFixed(1)],postm:['ポストのトリック',n=>'+'+(SC.tr.post+.3*n).toFixed(1)],sokko:['速攻のトリック',n=>'+'+(.5*n).toFixed(1)],nagaki:['ラリー倍率の上限',n=>'×'+(SC.ral.max+n).toFixed(1)],
  hard:['打つ速さ',n=>'+'+12*n+'%'],big:['マレット',n=>'+'+25*n+'%'],wide:['相手のゴール',n=>'+'+2*Math.min(20*n,WSEG-RC)],box:['箱の間隔',n=>'×'+Math.pow(.65,n).toFixed(2)],life:['置いた物',n=>'×'+(1+.6*n).toFixed(1)],
  zan:['パリィ後の敵スタン',n=>(RG.parStun+.2*n).toFixed(1)+'秒'],tsuki:['当てたときのスタン',n=>(.3*n).toFixed(1)+'秒'],juugeki:['耐久への蓄積',n=>'+'+50*n+'%'],hahen:['ブレイク時',n=>'耐久の'+10*n+'%'],
  togi:['白以上の球の速さ',n=>'+'+(15+10*(n-1))+'%'],homing:['曲がる強さ',n=>'×'+n],yoin:['持ち越す C',n=>Math.round(Math.min(.75,.3+.15*(n-1))*100)+'%'],
  shinshoku:['当てたときのダメージ',n=>'C×'+Math.round(shinRate(n)*100)+'%'],jump:['ジャンプ台の出やすさ',n=>String(RG.jumpW[Math.min(n,RG.jumpW.length-1)])],
  iatsu:['敵マレットの速さ',n=>'−'+Math.round((1-iatsuK(n))*100)+'%'],mekura:['敵の反応',n=>(cpuAt(curD()).re*(1+.1*n)).toFixed(2)+'秒'],yugami:['敵の狙いのずれ',n=>'×'+(1+.15*n).toFixed(2)],
  jitan:['敵の陣地で持てる時間',n=>jitanS(n)+'秒'],curve:['曲がる強さ',n=>(RG.curve*n).toFixed(1)+'/秒'],kankyu:['真ん中を越えると',n=>'+'+12*n+'%'],brkext:['BREAK のスタン',n=>(RG.dura.stun+n)+'秒']};
const NKEYS=PKEYS.filter(k=>!PASS[k].rare),RKEYS=PKEYS.filter(k=>PASS[k].rare);
const favItems=()=>KEYS.filter(q=>q!=='super'&&(q!=='jump'||RUN.pass.includes('jump'))); // ひいきで選べるアイテム（ジャンプ台は解禁後）
/* 一覧用：Lv を含めた今の効き */
const iatsuK=n=>Math.max(.6,1-.08*n),jitanS=n=>Math.max(2,HOLD-.5*n); // 威圧：敵マレット最高速の倍率（最大 −40%）／時短爆発：敵の陣地の持てる秒（最短2秒）
const FXT_P={hard:n=>'打つ速さ +'+12*n+'%',big:n=>'マレット +'+25*n+'%',wide:n=>'相手のゴール 左右に +'+Math.min(20*n,WSEG-RC),box:n=>'箱の間隔 ×'+Math.pow(.65,n).toFixed(2),
  life:n=>'置いた物 ×'+(1+.6*n).toFixed(1),fav:()=>IT[RUN.fav].n+' が3倍出やすい',gosen:()=>'パリィ成功で箱がすぐ出る',giri:()=>'受付半分・成功で次のダメージ ×2',
  zan:n=>'パリィ後の敵スタン +'+(.2*n).toFixed(1)+'秒',tsuki:n=>'パリィ球に当たった敵 '+(.3*n).toFixed(1)+'秒スタン',
  smashp:n=>'スマッシュのC ×'+mAt(n),nenrin:n=>'全ダメージ ×'+nenK(n).toFixed(1)+'（1周ごと +'+Math.round(SC.grow.nen*n*100)+'%）',tanren:n=>'スマッシュ1回ごと C +'+SC.grow.tan*n+'（今 +'+Math.round(tanC(n))+'）',mikiri:n=>'パリィ1回ごと C +'+SC.grow.mik*n+'（今 +'+Math.round(mikC(n))+'）',
  sokoage:n=>'すべての当たりのC +'+Math.round(6*n*fk()),jumpm:n=>'自分の置物（加速床・ジャンプ台・バンパー）のC ×'+mAt(n)+'・空中 +'+(.1*n).toFixed(1),gyaku:n=>'ライフ3以下で C +'+Math.round(10*n*fk()),chiku:n=>'自陣で持つ間 1秒ごと C +'+Math.round(8*n*fk()),
  counter:n=>'パリィのC ×'+mAt(n),shiden:n=>'紫の時 ×'+mAt(n),bankm:n=>'バンク +'+(.2*n).toFixed(1),postm:n=>'ポスト +'+(.3*n).toFixed(1),sokko:n=>'3往復以内 +'+(.5*n).toFixed(1),
  nagaki:n=>'ラリー上限 +'+n+'・5往復未満×0.85',togi:n=>'白以上で球 +'+(15+10*(n-1))+'%・バンパー貫通',namak:n=>'赤〜橙でゴール→次のC +'+Math.round(30*n*fk()),kasane:n=>'パリィで C を足す（加算 ×'+Math.pow(1.2,n-1).toFixed(2)+'）・打撃は半分',
  renge:n=>'触るたび C +'+Math.round(4*n*fk())+' ずつ重なる',kyuki:()=>'敵HP半分以上を1本で→ライフ+1',yoin:n=>'C の '+Math.round(Math.min(.75,.3+.15*(n-1))*100)+'% を次のパックへ',kaihou:()=>'そのラリー中 C が下がらない・虹で×1.3',amp:n=>'全ダメージ ×'+mAt(n),
  shinshoku:n=>'ブレイクなし・敵マレットへの打撃で C×'+Math.round(shinRate(n)*100)+'% のダメージ',
  juugeki:n=>'耐久への蓄積 +'+(50*n)+'%',hahen:n=>'ブレイク時 耐久上限の '+(10*n)+'% ダメージ',
  iatsu:n=>'敵マレットの速さ −'+Math.round((1-iatsuK(n))*100)+'%',mekura:n=>'敵の反応 ×'+(1+.1*n).toFixed(1),yugami:n=>'敵の狙いのずれ ×'+(1+.15*n).toFixed(2),
  jitan:n=>'敵の陣地で持てる時間 '+jitanS(n)+'秒（ふつうは'+HOLD+'秒）',curve:n=>'自分が打った球が曲がる '+(RG.curve*n).toFixed(1)+'/秒',kankyu:n=>'真ん中を越えると +'+12*n+'%（1打に1回）',brkext:n=>'GUARD BREAK のスタン '+(RG.dura.stun+n)+'秒',
  jump:n=>'出やすさ '+RG.jumpW[Math.min(n,RG.jumpW.length-1)]+'（ほかは5）・敵の方へ飛ぶ',homing:n=>'曲がる強さ ×'+n+(n>=2?'・跳ね返っても'+RG.homeT+'秒':''),slot:()=>'アイテム欄 3つ'};
const FXT_E={hard:n=>'打つ速さ +'+12*n+'%',big:n=>'マレット +'+25*n+'%',wide:n=>'自分のゴール 左右に +'+Math.min(20*n,WSEG-RC),life:n=>'ジャンプ台 ×'+(1+.6*n).toFixed(1)};
const RUN={gr:{smash:0,parry:0},log:[],mst:null,shots:[],breakT:0,dur:0,durMax:300,durFlash:0,life:7,hp:100,hpMax:100,hpShow:100,hpFlash:0,sc:null,scT:0,pops:[],carry:0,nextC:0,maxDmg:0,expl:false,home:0,listMode:'run',listPg:0,sbBack:null,dOv:null,pOv:null,E:null,items:[],listBack:null,on:false,stage:0,loop:0,wins:0,pass:[],epass:[],lv:{},elv:{},fav:'jump',skills:[],ov:{},cpuOv:{},double:false,res:null,t:0,cards:[],enemy:null,
  sk:{jump:0,charge:0,block:0},tele:[],pfl:{},reached:0};
let SB_FREEZE=false,SB_SLOW=false;

/* ---- 本体の値の準備 ---- */
Object.assign(BOSSC,{hp:RG.boss.hp,lives:RG.boss.lives,ph2:RG.boss.ph2,ph3:RG.boss.ph3,par2:1,parDelay:0}); // パリィ球のゴールも1点、パリィ後の止め方は下の parStun（全部の敵で同じ）
RULE.win=RG.hp;RULE.pst=false;RULE.multi=false; // パック2つ・ノンストップはローグ版では使わない
 // パリィ後の敵の止め方はローグ版の parStun を使う

RULE.hold=(side,h)=>RUN.on&&side===1&&pl('jitan')?Math.min(h,jitanS(pl('jitan'))):h;
const best=()=>{try{return JSON.parse(localStorage.getItem('ah_rogue')||'{}')}catch(e){return {}}};
const saveBest=o=>{try{localStorage.setItem('ah_rogue',JSON.stringify(o))}catch(e){}};

function applyMods(){const p=P[0];
  if(RUN.on&&mode==='cpu'){if(BOSS.on)Object.assign(LV[3],bossLv());else if(lvl===4)LV[4]=stageLv()} // 目くらまし・ゆがみを今の CPU にも反映
  for(const q of P){delete q.hm;delete q.mr;delete q.boxK;delete q.lifeK;delete q.parK;delete q.iw}WB.t=0;if(!BOSS.on)WB.bl=WB.br=0;
  for(const k of RUN.pass)PASS[k].ap(p,RUN.lv[k]||1);
  {const w=Object.assign({},IW),jl=RUN.pass.includes('jump')?(RUN.lv.jump||1):0;w.jump=IW.jump>0?RG.jumpW[Math.min(jl,RG.jumpW.length-1)]:0; // ジャンプ台はパークを取るまで出ない
    if(RUN.pass.includes('fav'))w[RUN.fav]=(w[RUN.fav]||1)*3;p.iw=w}
  SLOTS=RUN.pass.includes('slot')?3:2;if(p.items.length>SLOTS)p.items.length=SLOTS;
  if(!BOSS.on)for(const k of RUN.epass)PASS[k].ap(P[1],RUN.elv[k]||1);
  P[1].parFrz=true; // パリィの時間停止中は CPU も完全に止まる
  P[0].maxV=3400*RG.malletK;P[1].maxV=(LV[lvl]?LV[lvl].sp:1100)*RG.malletK*(pl('iatsu')?iatsuK(pl('iatsu')):1); // マレットの最高速（本体の初期値 3400／CPU は強さの値）を ×0.9
  for(const k in RUN.ov){if(k==='wt')WB.t=RUN.ov[k];else p[k]=RUN.ov[k]}
  bossField()}
const curD=()=>RUN.dOv!=null?RUN.dOv:RUN.E?RUN.E.d:0;
function brkLv(L){const m=pl('mekura'),y=pl('yugami');if(m)L.re*=1+.1*m;if(y)L.err*=1+.15*y;return L} // 目くらまし・ゆがみ
function stageLv(){const L=cpuAt(curD());if(RUN.E&&RUN.E.quirk)QUIRK[RUN.E.quirk].f(L);return brkLv(Object.assign(L,RUN.cpuOv))}
const LV3=Object.assign({},LV[3]); // NULL の元の動き
function bossLv(){const L=Object.assign({},LV3);if(RUN.loop===0){const a=cpuAt(SC.nullD);for(const k of ['sp','re','err','pw','tr'])L[k]=a[k]} // 最初の NULL は d=0.5 の動き（技はそのまま）
  return brkLv(Object.assign(L,RUN.cpuOv))}
/* ---- 戦力ポイントで敵を組み立てる ---- */
function budget(){const k=STAGES[RUN.stage].k,B=RUN.pOv!=null?RUN.pOv:k==='zako'?RG.bud.z*RUN.loop:RG.bud.e0+RG.bud.e*RUN.loop;return Math.max(0,Math.min(RG.bud.max,B))}
const pick=a=>a[Math.floor(Math.random()*a.length)];
const cpuMatchNo=()=>RUN.loop===0?Math.min(RUN.stage,1):2*RUN.loop+(RUN.stage?1:0);
const dCurve=m=>m<=RG.dFull?m/RG.dFull:Math.min(2,1+(m-RG.dFull)/RG.dSpan);
function buildEnemy(){const k=STAGES[RUN.stage].k,C=RG.cost,E={kind:k,B:budget(),d:0,quirk:null,skill:null,up:0,hpUp:0,pass:[],lv:{}};let R=E.B;
  const add=q=>{if(!E.lv[q]){E.pass.push(q);E.lv[q]=0}E.lv[q]++;R-=C[q]};
  E.d=Math.round(Math.min(2,dCurve(cpuMatchNo()))*100)/100;R-=E.d*C.d; // 動きの強さは周回で決まる曲線（予算の残りは HP・パーク・技に回る）
  if(k==='zako'){ // ザコ：残りの予算の半分で HP を買い、残りはステータス系パーク1種類（重ねがけ可）。技なし
    const q=pick(['hard','big','wide']);let pb=Math.max(0,R);
    E.hpUp=Math.min(RG.cap.hpUp,Math.floor(pb*.5/C.hp));pb-=E.hpUp*C.hp;R-=E.hpUp*C.hp;
    while(pb>=C[q]&&(E.lv[q]||0)<RG.cap[q]){add(q);pb-=C[q]}
    if(!(RUN.loop===0&&E.B===0))E.quirk=pick(Object.keys(QUIRK))}
  else{ // 強敵：技を1つ必ず → 2周目から技の強化 → 余りの3割で HP → 残りは技と相性のよいパーク
    {const all=Object.keys(SKILLS);let un=all.filter(q=>!(RUN.seenE||[]).includes(q));if(!un.length){RUN.seenE=[];un=all}E.skill=pick(un);RUN.seenE=(RUN.seenE||[]).concat(E.skill)} // 出る順番：このランでまだ会っていない強敵から（全部会ったら一巡）
    R-=C[E.skill];
    if(RUN.loop>=1){E.up=Math.min(RG.cap.up,Math.floor(Math.max(0,R)/8));R-=E.up*C.up}
    E.hpUp=Math.min(RG.cap.hpUp,Math.floor(Math.max(0,R)*.3/C.hp));R-=E.hpUp*C.hp;
    const pool=['hard','big','wide'].concat(E.skill==='jumper'?['life']:[]),pref=SKILL_PREF[E.skill];
    for(let n=0;n<60&&R>=1;n++){const cand=pool.filter(q=>C[q]<=R&&(E.lv[q]||0)<RG.cap[q]);if(!cand.length)break;const pc=cand.filter(q=>pref.includes(q));add(pc.length&&Math.random()<.6?pick(pc):pick(cand))}
    E.quirk=SKILL_QUIRK[E.skill]}
  return E}
/* 敵のマレットの耐久力：パワー（戦力ポイントの強さ）で決まる。受けた C の合計が超えるとスタン */
const powP=P=>RG.pow.base*Math.pow(RG.pow.r,P);
const duraFor=()=>Math.round(RG.dura.base*Math.pow(powP(curP())/RG.pow.base,RG.dura.exp));
/* 今の相手の戦力ポイント P（開発者メニューで変えた分も入る）と強さの表示 */
function curP(){if(STAGES[RUN.stage].k==='boss')return RG.nullP;const C=RG.cost;let P=curD()*C.d;for(const q of RUN.epass)P+=C[q]*(RUN.elv[q]||1);for(const q of RUN.skills)P+=C[q];return P+(RUN.E?RUN.E.up*C.up:0)}
const powOf=P=>{const v=RG.pow.base*Math.pow(RG.pow.r,P)*hpMaxFor()/SC.hp.zako;return v<1000?Math.max(50,Math.round(v/10)*10):v}; // 強さ＝戦力ポイントの指数 × HP（上限なし）
const powCol=v=>v<100?'#fff':v<500?YEL:v<2000?'#ffaa00':v<20000?(blink(4)?'#ff0055':'#ff6688'):(blink(8)?'#ff00ff':'#ff66ff');
const UP=()=>RUN.E?RUN.E.up:0;
const LV_VW={sp:480,re:.48,err:105,cd:12,pw:.9,tr:.3}; // d=0 の動き（「よわい」よりさらに弱い）
function cpuAt(d){const a=d<=1?LV_VW:LV[1],b=d<=1?LV[1]:LV[2],t=d<=1?d:d-1,L={n:'R'};
  for(const k of ['sp','re','err','cd','pw','tr'])L[k]=a[k]+(b[k]-a[k])*t;
  if(d>1)L.sp=LV[1].sp+(LV[2].sp-LV[1].sp)*t*.5; // 「つよい」の速さ 2700 は極端なので半分まで
  return L}
const diffName=d=>d<.2?'とてもよわい':d<.5?'よわい':d<.8?'ややよわい':d<1.2?'ふつう':d<1.6?'ややつよい':'つよい';

/* ================= 得点システム（チャクラ）：docs/ROGUE_SCORE.md =================
   ダメージ ＝ C ×（1＋トリック値の合計）× ラリー倍率 ×（×系パークの積）。敵は HP、自分はライフ制。
   C は自分のマレット・自分のアイテムに当たるたびに上書き（敵が触っても残る）。数値はすべて SC（開発者メニューから変えられる）。 */
const SC={
  c:{w:10,m:20,s:30,f:40,smash:75,parry:80,sup:100,boost:40,jump:35,bump:25}, // C の基本値：打撃 弱/中/強/速・スマッシュ・パリィ・スーパー・加速床・ジャンプ台・バンパー
  rainbow:160,tier:[0,15,25,40,60,80,100], // 虹の境目／段階（赤 橙 黄 緑 青 白 紫）の境目（C に上限はない）
  tr:{bank:.2,bank2:.4,post:.5,air:.3,long:.2,    // トリック値の加算：バンク（2回以上）・ポスト・空中・ロング
    stun:.3,wall:.03,item:.15,parry:.15,smash:.15, // 1ラウンド（サーブからゴールまで）の回数×：敵がスタンした・壁に当たった・アイテムを使った・パリィした・スマッシュした
    expl:.3,stunNow:.3,brk:.4},                    // 4秒ルールの爆発／敵がスタン中のゴール／敵が GUARD BREAK 中のゴール（ブレイク中はスタン中と重ならない）
  ral:{step:.1,max:3},minPct:.08,explodeMin:20,    // ラリー倍率の伸び・上限／最低ダメージ（敵の最大 HP の割合）／4秒ルール爆発の最低 C
  ccd:{wall:.3,smash:.3},                          // 回数カウントのクールタイム（秒）：壁・スマッシュは接触イベントが連射されるため、数える間隔をあける
  nullD:.5,                                        // 最初の NULL の動きの強さ d（技はそのまま）
  hp:{zako:100,elite:1.8,nullHp:600,g1:1.5,g2:1.5,gN:5}, // 敵の HP：ザコ・強敵の倍率・NULL／周回ごとの伸び（v1.81〜 ずっと ×1.5。gN 周目までが g1、そのあと g2）
  grow:{flat:.5,nen:.2,tan:.5,mik:3},              // v1.85〜：＋C 系の周回ごとの伸び／年輪の 1周×Lv の伸び／鍛錬 スマッシュ1回×Lv の C／見切り パリィ1回×Lv の C
  life:{max:7,heal:2},hpStep:.2,                   // 自分のライフの上限・報酬の回復／HP を買うと 1 段ごとに +20%
};
const TCOL=['#ff3344','#ff9a1a','#ffe014','#44e060','#3a9bff','#ffffff','#c050ff'],TNAME=['赤','橙','黄','緑','青','白','紫','虹'];
const MULT=[1,1.3,1.6,2,3,4.5]; // ×加速型パークの Lv ごとの倍率（Lv6 以降は ×1.5 ずつ）
const mAt=n=>n<=0?1:n<MULT.length?MULT[n]:MULT[MULT.length-1]*Math.pow(1.5,n-(MULT.length-1));
const shinRate=n=>Math.min(.85,.25+.15*(n-1)); // 侵食：敵マレットへの打撃で C の何割を即ダメージにするか（Lv1 25%〜）
const pl=k=>RUN.pass.includes(k)?(RUN.lv[k]||1):0; // パークの Lv（持っていなければ 0）
const fk=()=>1+SC.grow.flat*(RUN.loop||0); // ＋C 系パーク（底上げ・逆境・蓄気・連撃・なまくら）の周回補正（v1.85〜）
const nenK=(n,L=RUN.loop||0)=>1+SC.grow.nen*n*L; // 年輪：全ダメージの倍率
const tanC=n=>SC.grow.tan*n*((RUN.gr&&RUN.gr.smash)||0),mikC=n=>SC.grow.mik*n*((RUN.gr&&RUN.gr.parry)||0); // 鍛錬・見切り：取ってからの回数 × Lv で育つ C
const tierOf=c=>{let t=0;for(let i=1;i<SC.tier.length;i++)if(c>=SC.tier[i])t=i;if(pl('kaihou')&&c>=SC.rainbow)t=7;return t};
const tierHex=t=>t>=7?'#ff66ff':TCOL[clamp(t,0,6)];
const tierCol=t=>t>=7?'hsl('+Math.floor(clock*240%360)+',100%,60%)':TCOL[clamp(t,0,6)]; // 虹は色相が回る（3D 用）
const CS={c:0,tier:0,kind:'w',pk:new Set(),tr:{bank:0,post:0,air:0,long:0},streak:0,hold:0,pend:0};
const CR={stun:0,wall:0,item:0,parry:0,smash:0,wallT:-9,smashT:-9}; // 1ラウンド中の回数（サーブで 0 に戻る）／wallT・smashT はクールタイム用の最終カウント時刻
const isMallet=k=>k==='smash'||k==='w'||k==='m'||k==='s'||k==='f';
const UNITS=['','K','M','B','T','aa','ab','ac','ad','ae','af','ag','ah','ai','aj','ak','al','am','an'];
function fmtN(n){n=Math.max(0,+n||0);if(n<1000)return String(Math.round(n));let u=0;while(n>=999.5&&u<UNITS.length-1){n/=1000;u++}return (n>=100?n.toFixed(0):n>=10?n.toFixed(1):n.toFixed(2))+UNITS[u]}
function resetCS(){for(const k in CR)CR[k]=0;RUN.breakT=0;CS.pk=new Set();CS.kind='w';CS.c=RUN.carry>0?RUN.carry:0;CS.pend=RUN.carry>0?RUN.carry:0;RUN.carry=0;CS.tier=CS.c>0?tierOf(CS.c):0;CS.tr={bank:0,post:0,air:0,long:0};CS.streak=0;CS.hold=0}
function pop(txt,x,y,col,size,life=1.1,vy=-40){RUN.pops.push({txt,x,y,col,size,life,t:0,vy})}
function applyC(c,kind,used){const old=CS.tier;
  if(pl('kaihou')&&c<CS.c){ // チャクラ解放：C はそのラリー中の最大値を保つ（弱い打撃で上書きしても下がらない。印・種別も今の C のまま）
    if(isMallet(kind)&&CS.tier>=5&&pl('togi')){const k=1.15+.1*(pl('togi')-1);puck.vx*=k;puck.vy*=k} // 研ぎ澄まし：今の C が白以上なら球は速くなる
    return}
  CS.c=c;CS.tier=tierOf(c);CS.kind=kind;CS.pk=new Set(used||[]);
  CS.tr={bank:0,post:0,air:0,long:(isMallet(kind)&&puck.y>MID+60)?1:0}; // C を上書きしたら印は付け直し
  const col=tierHex(CS.tier);addFx('wave',puck.x,puck.y,52,'',col); // 上書きのたびに小さな輪（数字は段階が上がったときだけ）
  if(CS.tier>old){pop('C '+fmtN(c),puck.x,puck.y-52,col,CS.tier>=6?30:22,1.0);beep(500+CS.tier*140,.05,'square',.05)}
  if(isMallet(kind)&&CS.tier>=5&&pl('togi')){const k=1.15+.1*(pl('togi')-1);puck.vx*=k;puck.vy*=k} // 研ぎ澄まし：白以上でパックが速くなる
}
function setC(kind){const C=SC.c;let c=0;const used=[];
  if(kind==='smash'){c=(C.smash+tanC(pl('tanren')))*mAt(pl('smashp'));if(pl('smashp'))used.push('smashp');if(pl('tanren'))used.push('tanren')}
  else if(isMallet(kind)){c=C[kind];if(pl('kasane')){c*=.5;used.push('kasane')}}
  else if(kind==='parry'){c=(C.parry+mikC(pl('mikiri')))*mAt(pl('counter'));if(pl('counter'))used.push('counter');if(pl('mikiri'))used.push('mikiri')}
  else if(kind==='sup')c=C.sup;
  else if(kind==='boost'){c=C.boost*mAt(pl('jumpm'));if(pl('jumpm'))used.push('jumpm')}
  else if(kind==='jump'){c=C.jump*mAt(pl('jumpm'));if(pl('jumpm'))used.push('jumpm')}
  else if(kind==='bump'){c=C.bump*mAt(pl('jumpm'));if(pl('jumpm'))used.push('jumpm')}
  if(kind==='parry'&&pl('kasane')){c=CS.c+c*Math.pow(1.2,pl('kasane')-1);used.push('kasane')} // 気の重ね：パリィは C を置きかえず足す
  if(pl('gyaku')&&RUN.life<=3){c+=10*pl('gyaku')*fk();used.push('gyaku')}
  if(isMallet(kind)&&pl('renge')){CS.streak++;c+=4*pl('renge')*CS.streak*fk();used.push('renge')}
  if(CS.pend>0){c+=CS.pend;CS.pend=0;used.push('yoin')}
  if(RUN.nextC>0){c+=RUN.nextC;RUN.nextC=0;used.push('namak')}
  if(pl('sokoage')){c+=6*pl('sokoage')*fk();used.push('sokoage')} // 底上げ：すべての当たりの C +6/Lv（無条件の汎用加算）
  applyC(c,kind,used)}
const mKind=sp=>sp>SMASH?'smash':sp<300?'w':sp<700?'m':sp<1100?'s':'f';
function calcDamage(expl){const T0=SC.tr;let c=CS.c>0?CS.c:SC.c.w;if(expl)c=Math.max(c,SC.explodeMin);
  const d={c,cEff:c,tricks:[],sum:0,T:1,rm:1,mm:1,mnote:[],perks:new Set(CS.pk),total:0,expl:!!expl,rally,kind:expl?'expl':(CS.c>0?CS.kind:'w'),tier:CS.tier};
  let sum=0;const add=(n,v,col,pk)=>{if(!(v>0))return;sum+=v;d.tricks.push({n,v,col});if(pk)d.perks.add(pk)};
  if(expl)add('EXPLODE',T0.expl,'#ff6644');
  if(CS.tr.bank>=1)add('BANK',(CS.tr.bank>=2?T0.bank2:T0.bank)+.2*pl('bankm'),'#00ffff',pl('bankm')?'bankm':null);
  if(CS.tr.post)add('POST',T0.post+.3*pl('postm'),'#ffffff',pl('postm')?'postm':null);
  if(puck.air>0)add('AIR',T0.air+.1*pl('jumpm'),'#ffaa00',pl('jumpm')?'jumpm':null);
  if(CS.tr.long)add('LONG',T0.long,'#55ff55');
  if(pl('sokko')&&rally<=3)add('SOKKO',.5*pl('sokko'),'#ffee44','sokko');
  const cnt=(n,k,col)=>{if(CR[k]>0)add(n+'×'+CR[k],CR[k]*T0[k],col)}; // 1ラウンド中の動きを全部トリック値に乗せる
  cnt('STUN','stun','#99ddff');cnt('WALL','wall','#aaaaaa');cnt('ITEM','item','#ffcc66');cnt('PARRY','parry','#3399ff');cnt('SMASH','smash','#ff3366');
  if(RUN.breakT>0)add('BREAK',T0.brk,'#66ccff');else if(P[1].stun>0)add('STUNNED',T0.stunNow,'#99ddff');
  d.sum=sum;
  const raw=1+SC.ral.step*rally;d.rm=Math.min(raw,SC.ral.max+pl('nagaki'));if(pl('nagaki')&&raw>SC.ral.max)d.perks.add('nagaki');
  d.T=(1+sum)*d.rm; // トリック値 T＝（1＋各種加算）×ラリー倍率（ラリー倍率は最後に掛ける）
  let mm=1;const pm=(n,v,pk)=>{mm*=v;d.mnote.push({n,v});if(pk)d.perks.add(pk)}; // ×系パークは「C を N 倍した」ものとして見せる
  if(pl('amp'))pm('AMP',mAt(pl('amp')),'amp');
  if(pl('shiden')&&CS.tier>=6)pm('紫電',mAt(pl('shiden')),'shiden'); // 紫電：紫以外は ×1.0（罰なし。v1.78〜）
  if(pl('kaihou')&&CS.tier>=7)pm('虹',1.3,'kaihou');
  if(pl('nagaki')&&rally<5)pm('長期戦',.85,'nagaki');
  if(pl('nenrin')&&RUN.loop>0)pm('年輪',nenK(pl('nenrin')),'nenrin');
  if(RUN.double)pm('×2',2,'giri');
  d.mm=mm;d.cEff=c*mm;d.total=d.cEff*d.T;
  const mn=RUN.hpMax*SC.minPct;if(d.total<mn){d.total=mn;d.min=true}
  d.total=Math.round(d.total);return d}
function guardBreak(){RUN.dur=0;RUN.durFlash=1.2;const bt=RG.dura.stun+pl('brkext');RUN.breakT=bt;stunE(bt,pl('brkext')?'brkext':null);sfx('stun',P[1].x);juice(16,.08,.9,.5,'#66ccff');
  pop('GUARD BREAK',P[1].x,P[1].y+64,'#66ccff',20,1.6,-20);
  if(pl('hahen')&&!RG.infEnemy){const dmg=Math.floor(RUN.durMax*.1*pl('hahen'));RUN.hp=Math.max(0,RUN.hp-dmg);RUN.hpFlash=1;RUN.hahen=(RUN.hahen||0)+dmg; // 破片：ブレイクの瞬間、耐久上限の 10%/Lv をダメージ
    pop(fmtN(dmg),P[1].x,P[1].y-40,'#f368e0',18,1,-30);
    if(RUN.hp<=0)directKill('hahen','hahen',RUN.hahen)}}
/* 侵食：GUARD が溜まる代わりに、敵マレットへの打撃がそのまま微ダメージになる（倒し切り可） */
function chipHit(x,y){if(RG.infEnemy)return;const dmg=Math.max(1,Math.floor(CS.c*shinRate(pl('shinshoku'))));
  RUN.hp=Math.max(0,RUN.hp-dmg);RUN.hpFlash=1;RUN.chip=(RUN.chip||0)+dmg;
  pop(fmtN(dmg),x,y,'#8aff5a',14,.7,-30);
  if(RUN.hp<=0)chipKill()}
function chipKill(){directKill('chip','shinshoku',RUN.chip)}
function directKill(kind,key,total){accRound(0); // ゴール以外の勝ち方をゴールに合流させる：スコアを勝ち点-1（ボスは HP 1）にしておいて本体の goal を呼ぶ
  RUN.shots.push({kind,c:0,cEff:0,mm:1,mnote:[],T:0,sum:0,rm:1,rally:0,tricks:[],perks:[key],dmg:total||0,kill:true,min:false,tier:0});
  if(BOSS.on)BOSS.hp=1;else{P[0].score=RULE.win-1;addFx('nulldie',P[1].x,P[1].y,1,'','#3dff7a')}
  _goal(0)}
function postGoal(d,expl){const r=d.total/RUN.hpMax,col=tierHex(CS.tier);RUN.hpFlash=1;
  if(r>=.5||d.kill){juice(26,.14,1.6,.9,'#ffffff');addFx('wave',FW/2,FY0,320,'','#ffffff')}else if(r>=.2)juice(14,.07,.9,.45,col);
  if(r>=.2)sfx('smash',1500,FW/2);if(r>=.5)sfx('boom',FW/2);
  for(const m of [1e3,1e6,1e9,1e12])if(d.total>=m&&(RUN.maxDmg||0)<m){pop(fmtN(m)+' BREAK!',FW/2,MID-220,'#ffee44',34,2,-10);juice(20,.1,1.2,.8,'#ffee44')} // 桁を初めて超えた
  RUN.maxDmg=Math.max(RUN.maxDmg||0,d.total);
  if(pl('kyuki')&&d.total>=RUN.hpMax*.5){RUN.life=Math.min(SC.life.max,RUN.life+1);d.perks.add('kyuki')}
  if(pl('namak')&&CS.tier<=1)RUN.nextC=30*pl('namak')*fk();
  if(pl('yoin'))RUN.carry=CS.c*Math.min(.75,.3+.15*(pl('yoin')-1));
  if(d.kill&&!BOSS.on)addFx('nulldie',P[1].x,P[1].y,1,'','#3dff7a')}
/* 敵の HP：ザコ 100・強敵 ×1.8（5周目まで ×1.35／周、そのあと ×2.2／周）。HP を買った分は +20% ずつ */
function hpMaxFor(){const k=STAGES[RUN.stage].k;if(k==='boss')return SC.hp.nullHp;const H=SC.hp,L=RUN.loop||0,gr=Math.pow(H.g1,Math.min(L,H.gN))*Math.pow(H.g2,Math.max(0,L-H.gN));
  return Math.round(H.zako*(k==='elite'?H.elite:1)*gr*(1+SC.hpStep*(RUN.E?RUN.E.hpUp||0:0)))}

/* ---- 試合を始める ---- */
const newMst=()=>({wall:0,parry:0,smash:0,stun:0,item:0,goals:0,lost:0,rallyMax:0});
function accRound(scorer){const m=RUN.mst;if(!m)return;for(const k of ['wall','parry','smash','stun','item'])m[k]+=CR[k];m.rallyMax=Math.max(m.rallyMax,rally||0);if(scorer===0)m.goals++;else m.lost++;for(const k of ['wall','parry','smash','stun','item'])CR[k]=0} // 1ラウンドの回数を試合の合計へ
function logMatch(win){const m=RUN.mst||newMst(),st=STAGES[RUN.stage],sh=RUN.shots;
  RUN.log.push({no:RUN.log.length+1,loop:RUN.loop||0,kind:st.k,enemy:st.k==='boss'?'NULL':enemyName(),d:+curD().toFixed(2),pow:Math.round(powOf(curP())),hpMax:RUN.hpMax,win,life:RUN.life,cnt:Object.assign({},m),
    shots:sh.map(x=>({kind:x.kind,c:x.cEff,T:x.T,rm:x.rm,rally:x.rally,dmg:x.dmg,kill:x.kill,tricks:x.tricks.map(t=>t.n+'+'+t.v.toFixed(2)),perks:x.perks.slice()})),
    perks:RUN.pass.map(k=>PASS[k].n+(PASS[k].st?'Lv'+(RUN.lv[k]||1):'')).join('・')})}
function startMatch(){RUN.mst=newMst();RUN.double=false;RUN.tele=[];RUN.sc=null;RUN.shots=[];RUN.breakT=0;RUN.pops=[];RUN.expl=false;RUN.chip=0;RUN.hahen=0;if(!(RUN.life>0))RUN.life=SC.life.max;RUN.sk={jump:RG.jumpT*.6,charge:RG.chargeT*.6,block:1.5,rush:RG.rush.cd*.5,snipe:RG.snipe.cd*.4,steal:3};skReset();
  const st=STAGES[RUN.stage];
  if(st.k==='boss'){BOSS.on=false;Object.assign(LV[3],bossLv());bossStart()}
  else{bossOff();LV[4]=stageLv();start('cpu',4)}
  RULE.win=RG.hp;RUN.hpMax=hpMaxFor();RUN.hp=RUN.hpMax;RUN.hpShow=RUN.hpMax;RUN.durMax=duraFor();RUN.dur=0;RUN.durFlash=0;applyMods();resetCS();P[0].box.cd=4*(P[0].boxK||1);P[0].items=(RUN.items||[]).slice(0,SLOTS); // アイテム欄は前の試合から持ち越し
  if(st.k!=='boss'&&RG.noItems){const b=P[1].box;b.on=false;b.cd=99;P[1].items=[]} // ザコ・強敵は箱を出さない（毎フレーム 99 に戻す）
  RUN.reached=Math.max(RUN.reached,RUN.stage+1)}
function newRun(){Object.assign(RUN,{gr:{smash:0,parry:0},seenE:[],log:[],mst:null,on:true,stage:0,loop:0,wins:0,rwN:0,life:SC.life.max,carry:0,nextC:0,maxDmg:0,items:[],pass:[],lv:{},skills:[],double:false,reached:0,startPerk:null});
  openPick('start')} // 最初のパークは3系統から1つ選ぶ（v1.81〜）
/* 次の相手を組み立てる（ボスは固定） */
function pickEnemy(){const k=STAGES[RUN.stage].k;if(k==='boss'){RUN.E=null;RUN.skills=[];RUN.enemy=null;RUN.epass=[];RUN.elv={};return}
  const E=buildEnemy();RUN.E=E;RUN.skills=E.skill?[E.skill]:[];RUN.enemy=E.skill?SKILLS[E.skill]:null;RUN.epass=E.pass.slice();RUN.elv=Object.assign({},E.lv)}
function toIntro(){state='rg_intro';RUN.t=0;beep(660,.05);beep(990,.06,'square',.06,.07)}
function toTitle(){RUN.on=false;SLOTS=2;bossOff();clearMatch();placed.forEach(drop);placed=[];P=[mk(0),mk(1)];WB.t=0;bossField();state='rg_title';RUN.t=0}

/* ---- 報酬（v1.81〜）：決め球・崩し・支えの3系統から1枚ずつ ----
   mode：normal＝ふつうの報酬（引き直し＝ライフ −1、スキップ＝ライフ +3、取るとライフ +2）／start＝ランの最初（レアなし）／
         boss＝NULL のあと（レア3枚から1つ・ライフ全回復）／mini＝エンドレスのザコのあと（持っているパークの Lv UP 2枚から1つ）。
   出やすさ：相性 ×2、持っている物の Lv UP ×1.5、最初の報酬2回は崩しの分かりやすい物 ×2。各枚 rareP で同じ系統のレアに置きかわる */
const canTake=k=>!RUN.pass.includes(k)||PASS[k].st;
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function wpick(keys,wf){let tot=0;const ws=keys.map(k=>{const w=wf(k);tot+=w;return w});if(!keys.length||tot<=0)return null;let r=Math.random()*tot;for(let i=0;i<keys.length;i++){r-=ws[i];if(r<0)return keys[i]}return keys[keys.length-1]}
function cardW(k){let w=1;if(synWith(k))w*=2;if(RUN.pass.includes(k))w*=1.5;if((RUN.rwN||0)<2&&EASY_BRK.includes(k))w*=2;return w}
const lanePool=(ln,rare,ex=[])=>PKEYS.filter(k=>laneOf(k)===ln&&!!PASS[k].rare===!!rare&&canTake(k)&&!ex.includes(k));
function makeCards(mode='normal'){RUN.favPick=pick(favItems());RUN.pickMode=mode;RUN.cards=[];const used=()=>RUN.cards.map(c=>c.k);
  if(mode==='boss'){for(const ln of LORDER){const k=wpick(lanePool(ln,true,used()),cardW);if(k)RUN.cards.push({k,ln,rare:1})}
    for(const ln of LORDER){if(RUN.cards.length>=3)break;if(RUN.cards.some(c=>c.ln===ln))continue;const k=wpick(lanePool(ln,false,used()),cardW);if(k)RUN.cards.push({k,ln})} // レアが足りない系統はふつうのパークで
    RUN.cards.sort((a,b)=>LORDER.indexOf(a.ln)-LORDER.indexOf(b.ln));return}
  if(mode==='mini'){for(const k of shuffle(RUN.pass.filter(k=>PASS[k].st))){if(RUN.cards.length>=2)break;RUN.cards.push({k,ln:laneOf(k)})}
    while(RUN.cards.length<2){const k=wpick(PKEYS.filter(q=>!PASS[q].rare&&canTake(q)&&!used().includes(q)),cardW);if(!k)break;RUN.cards.push({k,ln:laneOf(k)})}return}
  for(const ln of LORDER){let k=null,rare=0;
    if(mode!=='start'&&Math.random()<RG.rareP){k=wpick(lanePool(ln,true,used()),cardW);if(k)rare=1}
    if(!k)k=wpick(lanePool(ln,false,used()),cardW);
    if(k)RUN.cards.push({k,ln,rare})}}
function openPick(mode){RUN.rerolled=false;makeCards(mode);state='rg_pick';RUN.t=0}
function givePerk(key){if(RUN.pass.includes(key))RUN.lv[key]=(RUN.lv[key]||1)+1;else{RUN.pass.push(key);RUN.lv[key]=1}if(key==='fav')RUN.fav=RUN.favPick;if(key==='shinshoku')RUN.dur=0}
const CARD=k=>RUN.cards.length===2?{x:70+k*250,y:MID-190,w:210,h:330}:{x:24+k*192,y:MID-190,w:168,h:330};
const PK_BTN={x:30,y:MID+166,w:160,h:60},RR_BTN={x:214,y:MID+166,w:172,h:60},SK_BTN={x:410,y:MID+166,w:160,h:60};
const canReroll=()=>(RUN.pickMode==='normal'||RUN.pickMode==='start')&&!RUN.rerolled&&RUN.life>1;
const canSkip=()=>RUN.pickMode==='normal'&&!RUN.sbBack;
function reroll(){if(!canReroll())return;RUN.life--;RUN.rerolled=true;makeCards(RUN.pickMode);RUN.t=.3;sfx('get')}
function skipReward(){if(!canSkip())return;RUN.life=Math.min(SC.life.max,RUN.life+3);RUN.rwN=(RUN.rwN||0)+1;beep(660,.05);nextStage()}
function takeCard(k){const c=RUN.cards[k];if(!c)return;const mode=RUN.pickMode;givePerk(c.k);sfx('pwr');
  if(RUN.sbBack){state=RUN.sbBack;RUN.sbBack=null;if(state==='play'||state==='goal'||state==='pause')applyMods();return} // 開発者メニューから引いた報酬：今の試合に戻る（勝ちにはしない）
  if(mode==='boss')RUN.life=SC.life.max;else if(mode==='normal'){RUN.life=Math.min(SC.life.max,RUN.life+SC.life.heal);RUN.rwN=(RUN.rwN||0)+1}
  if(mode==='start'){RUN.startPerk=c.k;pickEnemy();toIntro();return}
  nextStage()}
/* 次の戦へ：最初の1周はザコ→強敵→NULL、NULL を倒したらエンドレス（ザコ→強敵→報酬 の繰り返し） */
function nextStage(){if(RUN.loop===0&&RUN.stage<2)RUN.stage++;else if(RUN.loop>0&&RUN.stage===0)RUN.stage=1;else{RUN.loop++;RUN.stage=0}pickEnemy();toIntro()}

/* ---- 本体の関数を包む ---- */
const _goal=goal;
goal=function(scorer){
  if(!RUN.on)return _goal(scorer);
  accRound(scorer);
  const expl=RUN.expl;RUN.expl=false;RUN.sc=null;RUN.scT=0;
  if(scorer===1){ // 敵のゴール：ライフ −1（いつも1）
    if(!RG.infMe)RUN.life--;const dead=RUN.life<=0;RUN.sc={life:true};CS.streak=0;
    if(BOSS.on)BOSS.lives=dead?1:9;else P[1].score=dead?RULE.win-1:0;
    const r=_goal(scorer);if(BOSS.on&&!dead)BOSS.lives=2;return r}
  const d=calcDamage(expl);RUN.double=false;
  if(!RG.infEnemy)RUN.hp=Math.max(0,RUN.hp-d.total);
  const kill=RUN.hp<=0&&!RG.infEnemy;d.kill=kill;
  if(BOSS.on){const tier=kill?0:clamp(Math.ceil(RUN.hp/RUN.hpMax*3),1,3);BOSS.hp=kill?1:tier+1} // NULL は HP 600 を 3 段階（66%・33%）に分けて、本体のボス処理に渡す
  else P[0].score=kill?RULE.win-1:0;
  RUN.sc=d;postGoal(d,expl);
  RUN.shots.push({kind:d.kind,c:d.c,cEff:d.cEff,mm:d.mm,mnote:d.mnote,T:d.T,sum:d.sum,rm:d.rm,rally:d.rally,tricks:d.tricks,perks:[...d.perks],dmg:d.total,kill,min:!!d.min,tier:d.tier}); // 結果画面用：どのショットで何点
  RUN.breakT=0;
  return _goal(scorer)};
const _explode=explode;
explode=function(side){RUN.expl=RUN.on&&side===1;return _explode(side)};
/* 打撃・壁：C の更新とトリックの記録 */
const _hit=hit;
hit=function(x,y,sp,txt,who=-1,wn=null){
  if(RUN.on&&state==='play'){
    if(wn){if(sp>=200&&clock-CR.wallT>=SC.ccd.wall){CR.wall++;CR.wallT=clock} // 壁に当たった回数（1ラウンド。接触イベントが連射されるのでクールタイムつきで数える）
      if(sp>=300&&CS.c>0&&CS.tr.bank<2){CS.tr.bank++;CS.tr.long=0;addFx('wave',x,y,46,'','#00ffff')}} // バンク：自分の打撃のあとに壁へ当たった
    else if(who===0){if(sp>=80){const k=mKind(sp);if(k==='smash'&&clock-CR.smashT>=SC.ccd.smash){CR.smash++;CR.smashT=clock;if(pl('tanren'))RUN.gr.smash++}setC(k)}}
    else if(who===1){CS.tr.long=0;CS.streak=0;
      if(CS.c>0&&sp>=100&&P[1].stun<=0){
        if(pl('shinshoku'))chipHit(x,y); // 侵食：耐久は溜まらず、その場で微ダメージ
        else{RUN.dur+=CS.c*(1+.5*pl('juugeki')); // 敵のマレットが受けた C を積み上げる（重撃で増える）。耐久力を超えるとスタン
          if(RUN.dur>=RUN.durMax)guardBreak()}}}}
  return _hit(x,y,sp,txt,who,wn)};
const _postHit=postHit;
postHit=function(x,y,v){if(RUN.on&&state==='play'&&v>=100&&CS.c>0&&!CS.tr.post){CS.tr.post=1;CS.tr.long=0;addFx('wave',x,y,50,'','#ffffff')}return _postHit(x,y,v)};
const _bumperHit=bumperHit;
bumperHit=function(it,r){
  if(RUN.on&&it.rgBlock&&pl('togi')&&CS.tier>=5&&CS.c>0){breakItem(it);return 0} // 研ぎ澄まし：白以上の C は敵のバンパーを貫く
  const v=_bumperHit(it,r);if(RUN.on&&v&&it.o===0&&state==='play')setC('bump');return v};
const _superFire=superFire;
superFire=function(){const i=SUP.aim,r=_superFire();if(RUN.on&&i===0)setC('sup');return r};
const _serve=serve;
serve=function(side){const r=_serve(side);if(RUN.on){resetCS();skReset()}return r};
RULE.ev=(k,it)=>{if(RUN.on&&it&&it.o===0&&state==='play'){if(k==='jump')setC('jump');else if(k==='boost')setC('boost')}}; // 自分の加速床・ジャンプ台
/* パックを C の色に（3D の本体）。パックの枠は黄色で固定、一番上の 2D レイヤーで必ず描く（drawPuckRing） */
const _render3D=render3D;let puckTinted=false;
render3D=function(){
  if(meshes.puckMats){const on=RUN.on&&(state==='play'||state==='goal'||state==='pause');
    if(on){const c=tierCol(CS.c>0?CS.tier:0);meshes.puckMats[0].color.set(c);meshes.puckMats[1].color.set(c);puckTinted=true}
    else if(puckTinted){meshes.puckMats[0].color.set(PK.b);meshes.puckMats[1].color.set('#ffffff');puckTinted=false}}
  return _render3D()};
const _parryStart=parryStart;
parryStart=function(i,nx,ny){const r=_parryStart(i,nx,ny);
  if(RUN.on&&i===0){if(RUN.pass.includes('gosen')&&!P[0].box.on){spawnBox(P[0]);RUN.pfl.gosen=1.2}if(RUN.pass.includes('giri')){RUN.double=true;RUN.pfl.giri=1.2}}
  return r};
/* パリィ：時間停止が終わったあと、敵は少し動けない（残心で長く） */
const _parryFire=parryFire;
parryFire=function(dx,dy){const i=PAR.who,r=_parryFire(dx,dy);if(RUN.on&&i===0){CR.parry++;if(pl('mikiri'))RUN.gr.parry++;setC('parry')}if(RUN.on&&i===0)RUN.home=RG.homeT;if(RUN.on&&i===0)stunE(RG.parStun+.2*(RUN.pass.includes('zan')?(RUN.lv.zan||1):0),RUN.pass.includes('zan')?'zan':null);return r};
function stunE(t,pk){CR.stun++;const b=P[1];b.stun=Math.max(b.stun,t);addFx('impact',b.x,b.y,60,'',AURA);if(pk)RUN.pfl[pk]=Math.max(RUN.pfl[pk]||0,.6)}
/* ジャンプ台は置いた人の相手のゴールへ向けて飛ばす（本体の it.aim） */
const _place=place;
place=function(d){const n0=pid,r=_place(d);if(RUN.on&&d.i===0&&pid!==n0)CR.item++;const it=placed.find(q=>q.id===pid);if(RUN.on&&it&&it.type==='jump')it.aim=true;return r};
const _superOn=superOn;
superOn=function(i,sl){const was=P[i].pw,r=_superOn(i,sl);if(RUN.on&&i===0&&!was&&P[0].pw)CR.item++;return r};
const _stunP=stunP; // 本体のスタン（スーパーシュートを受けた）も数える
stunP=function(i){if(RUN.on&&i===1)CR.stun++;return _stunP(i)};
const _give=give;
give=function(p){if(RUN.on&&p.i===0&&RUN.pass.includes('fav'))RUN.pfl.fav=.8;return _give(p)};

const _update=update;
update=function(dt){
  for(const o of RUN.pops)o.t+=dt;RUN.pops=RUN.pops.filter(o=>o.t<o.life);RUN.hpFlash=Math.max(0,RUN.hpFlash-dt*2.5);RUN.breakT=Math.max(0,RUN.breakT-dt);RUN.durFlash=Math.max(0,RUN.durFlash-dt);if(RUN.sc)RUN.scT+=dt;
  if(state==='title'){toTitle()} // 本体のタイトル（中断→QUIT など）はローグライクのタイトルへ
  if(state.startsWith('rg_')){clock+=dt;flash=Math.max(0,flash-dt*4);for(const f of fx)f.t+=dt;for(let k=fx.length-1;k>=0;k--)if(fx[k].t>fx[k].life)fx.splice(k,1);
    RUN.t+=dt;if(state==='rg_intro'&&RUN.t>2.2)startMatch();return}
  if(SB_FREEZE&&(state==='play'||state==='goal')){clock+=dt;return}
  const par0=puck.par,lt0=puck.lastTouch,py0=puck.y;
  _update(SB_SLOW?dt*.25:dt);
  if(RUN.home>0){RUN.home-=dt;if(state!=='play'||(lt0!==0&&puck.lastTouch===0&&puck.par!==0))RUN.home=0} // （パリィの発射でも lastTouch は 0 になるので、par が付いていない＝マレットで触った時だけ） // Lv2〜：自分が触る・点が入るまで（homeT 秒まで）続く
  if(RUN.on&&state==='play'&&(puck.par===0||(RUN.home>0&&(RUN.lv.homing||1)>=2))&&puck.air===0&&PAR.who<0&&SUP.aim<0&&RUN.pass.includes('homing')){ // パリィホーミング：相手のゴールへ少しずつ向きを変える（速さはそのまま）
    const sp=Math.hypot(puck.vx,puck.vy),a=Math.atan2(puck.vy,puck.vx),b=Math.atan2(FY0-30-puck.y,FW/2-puck.x);let df=b-a;while(df>Math.PI)df-=2*Math.PI;while(df<-Math.PI)df+=2*Math.PI;
    const mx=RG.homing*(RUN.lv.homing||1)*dt*ts*SPD,t=a+clamp(df,-mx,mx);if(sp>1&&puck.y>FY0+40){puck.vx=Math.cos(t)*sp;puck.vy=Math.sin(t)*sp}}
  if(RUN.on&&state==='play'&&puck.lastTouch===0&&puck.par!==0&&puck.air===0&&PAR.who<0&&SUP.aim<0&&pl('curve')&&puck.vy<0&&puck.y>FY0+40){ // カーブ球：自分が打った球（パリィ球以外）が相手のゴールへ少し曲がる
    const sp=Math.hypot(puck.vx,puck.vy),a=Math.atan2(puck.vy,puck.vx),b=Math.atan2(FY0-30-puck.y,FW/2-puck.x);let df=b-a;while(df>Math.PI)df-=2*Math.PI;while(df<-Math.PI)df+=2*Math.PI;
    const mx=RG.curve*pl('curve')*dt*ts*SPD,t=a+clamp(df,-mx,mx);if(sp>1){puck.vx=Math.cos(t)*sp;puck.vy=Math.sin(t)*sp;RUN.pfl.curve=Math.max(RUN.pfl.curve||0,.15)}}
  if(lt0!==0&&puck.lastTouch===0)RUN.kk=false; // 緩急：自分が打つたびに1回ぶん
  if(RUN.on&&state==='play'&&pl('kankyu')&&!RUN.kk&&puck.lastTouch===0&&py0>MID&&puck.y<=MID&&puck.vy<0&&puck.air===0){RUN.kk=true;const k=1+.12*pl('kankyu');puck.vx*=k;puck.vy*=k;RUN.pfl.kankyu=.6;addFx('wave',puck.x,puck.y,40,'','#ffd35a')}
  if(RUN.on&&state==='play'&&live&&PAR.who<0&&SUP.aim<0&&pl('chiku')&&CS.c>0&&puck.y>MID&&!puck.boom){ // 蓄気：自陣で持つ間、1秒ごとに C がたまる
    CS.hold+=dt;if(CS.hold>=1){CS.hold-=1;const old=CS.tier;CS.c=CS.c+8*pl('chiku')*fk();CS.tier=tierOf(CS.c);CS.pk.add('chiku');if(CS.tier>old)pop('C '+fmtN(CS.c),puck.x,puck.y-52,tierHex(CS.tier),22,1)}}
  else if(puck.y<=MID)CS.hold=0;
  if(RUN.on&&RUN.steal>0&&state==='play'&&live&&PAR.who<0&&SUP.aim<0)stealTick(dt,lt0);
  if(RUN.on&&par0===0&&lt0!==1&&puck.lastTouch===1&&RUN.pass.includes('tsuki'))stunE(.3*(RUN.lv.tsuki||1),'tsuki'); // つらぬき：パリィ球に当たった敵
  for(const k in RUN.pfl)RUN.pfl[k]=Math.max(0,RUN.pfl[k]-dt);
  if(state==='over'&&RUN.on){const win=BOSS.on?BOSS.result==='win':P[0].score>=RULE.win;RUN.res=win?'win':'lose';state='rg_res';RUN.t=0;if(win)RUN.wins++;logMatch(win);RUN.items=P[0].items.filter(k=>k!=='restore');
    if(win&&STAGES[RUN.stage].k!=='boss')setTimeout(()=>_seq([523,659,784,1047],.08,'square',.06),300);
    if(!win)setTimeout(()=>_seq([392,330,262,196],.14,'square',.07),400)}
  if(RUN.on&&RG.noItems&&!BOSS.on&&P[1].box.cd>=90){P[1].box.on=false;P[1].box.cd=99}
  if(state==='play'&&RUN.on)skills(dt)};

/* ---- 強敵の技 ---- */
function skills(dt){if(!live||PAR.who>=0||SUP.aim>=0)return;const S=RUN.skills;
  for(const t of RUN.tele){t.t-=dt;if(t.t<=0)t.go()}RUN.tele=RUN.tele.filter(t=>t.t>0);
  if(S.includes('jumper')){RUN.sk.jump-=dt;if(RUN.sk.jump<=0){RUN.sk.jump=RG.jumpT*Math.pow(.8,UP());skillFire('jumper')}}
  if(S.includes('blocker')){const alive=placed.some(q=>q.rgBlock&&!q.dead);if(!alive&&!RUN.tele.some(t=>t.k==='blocker')){RUN.sk.block-=dt;if(RUN.sk.block<=0){RUN.sk.block=RG.blockCD*Math.pow(.8,UP());skillFire('blocker')}}}
  if(S.includes('charger')&&!P[1].pw){RUN.sk.charge-=dt;if(RUN.sk.charge<=RG.tele&&!RUN.tele.some(t=>t.k==='charger'))skillFire('charger');}
  const k8=Math.pow(.8,UP());
  if(S.includes('rusher')){if(RUN.rushT>0){RULE.reach=RG.rush.reach;RUN.rushT-=dt;if(RUN.rushT<=0)rushEnd()}
    else if(!RUN.tele.some(t=>t.k==='rusher')){RUN.sk.rush-=dt;if(RUN.sk.rush<=0&&puck.y<MID+100){RUN.sk.rush=RG.rush.cd*k8;RUN.rushN=UP()>=2?1:0;skillFire('rusher')}}}
  if(S.includes('sniper')&&!RUN.tele.some(t=>t.k==='sniper')){RUN.sk.snipe-=dt;if(RUN.sk.snipe<=0&&puck.y<MID-60&&puck.air===0){RUN.sk.snipe=RG.snipe.cd*k8;skillFire('sniper')}}
  if(S.includes('thief')&&RUN.steal<=0){RUN.sk.steal-=dt;if(RUN.sk.steal<=0&&P[0].box.on){RUN.sk.steal=RG.steal.cd*k8;skillFire('thief')}}
}
function skReset(){RUN.rushT=0;RUN.rushN=0;RUN.steal=0;RULE.reach=0;RUN.tele=(RUN.tele||[]).filter(t=>t.k!=='sniper'&&t.k!=='rusher')}
/* CPU の狙いを決めたあと（本体の cpuUpdate から）：技の最中は狙いを上書きする */
RULE.cpu=function(dt){if(!RUN.on||BOSS.on||state!=='play')return;const b=P[1];
  if(RUN.rushT>0&&b.stun<=0){cpu.t=.1;cpu.strike=0;aim(b,puck.x,puck.y-30);b.boost=RG.rush.boost*(UP()>=3?1.15:1)} // とっしん：中央線を越えてパックを追う（ゴールはがら空き）
  else if(RUN.steal>0&&b.stun<=0){cpu.t=.1;cpu.strike=0;aim(b,P[0].box.x,MID+40);b.boost=1} // どろぼう：箱の方へ前に出る（打たない）
  else if(RUN.tele.some(t=>t.k==='sniper')&&puck.y<MID-30){cpu.t=.1;cpu.strike=0;aim(b,puck.x,Math.max(FY0+mrOf(1),puck.y-115));b.boost=1}} // 狙撃の前兆：球の後ろで止まる
function rushEnd(){RUN.rushT=0;RULE.reach=0;if(RUN.rushN>0){RUN.rushN--;skillFire('rusher',.5)}}
function snipeFire(t){if(!(puck.y<MID-30)||puck.air>0)return;const b=P[1];let dx=t.tx-puck.x,dy=FY1+40-puck.y;const d=Math.hypot(dx,dy);dx/=d;dy/=d; // NULL のツイン加速ショットの弱い版
  for(const L of [130,270]){const x=clamp(puck.x+dx*L,60,FW-60),y=clamp(puck.y+dy*L,FY0+80,FY1-160);bossPlaceBoost(x,y,dx,dy)}
  b.x=b.tx=clamp(puck.x-dx*72,MR,FW-MR);b.y=b.ty=clamp(puck.y-dy*72,FY0+MR,MID-MR);const v=RG.snipe.v*(1+.08*UP());
  Object.assign(puck,{vx:dx*v,vy:dy*v,lastTouch:1,sup:-1,par:-1});hit(b.x+dx*MR,b.y+dy*MR,v,'',1);slide(300,1400,.2,'sawtooth',.06)}
function stealTick(dt,lt0){const bx=P[0].box,b=P[1];
  if(!bx.on){RUN.steal=0;RULE.reach=0;stunE(RG.steal.safe,null);pop('SAFE!',b.x,b.y-60,'#c0ff33',22,1);return} // 先に箱を取った：どろぼうはひるむ
  if(lt0===0&&puck.lastTouch===1){RUN.steal=0;RULE.reach=0;stunE(RG.steal.stun,null);pop('BLOCK!',b.x,b.y-60,'#c0ff33',24,1);juice(10,.06,.6,.2,'#c0ff33');return} // 前に出たところに当てた
  RUN.steal-=dt;if(RUN.steal>0)return;RUN.steal=0;RULE.reach=0;
  bx.on=false;bx.cd=10*(P[0].boxK||1);addFx('wave',bx.x,bx.y,90,'','#c0ff33');const f=addFx('fly',bx.x,bx.y,1,'super',COL[1]);if(f){f.tx=b.x;f.ty=b.y}
  const ks=KEYS.filter(k=>IW[k]>0&&k!=='super');b.items=[pick(ks.length?ks:['boost'])];cpu.cd=.8;seq([400,300],.08,'square',.06);pop('うばわれた!',bx.x,bx.y-60,'#ff3355',22,1.2)}
function skillFire(k,tl){const T=RG.tele;beep(1760,.05,'square',.05);beep(1760,.05,'square',.05,.12);
  if(k==='jumper'){let x=0,y=0;for(let n=0;n<10;n++){x=rnd(110,FW-110);y=rnd(FY0+250,MID-130);if(!placed.some(q=>Math.hypot(q.x-x,q.y-y)<120))break}
    RUN.tele.push({k,x,y,t:T,go:()=>{const it={id:++pid,type:'jump',x,y,o:1,age:0,life:9.6*(P[1].lifeK||1),hit:0,mesh:null,rgJ:true};placed.push(it);enemyJumpMesh(it);sfx('place',x);addFx('wave',x,y,IT.jump.r+60,'',SKILLS.jumper.c)}})}
  else if(k==='blocker'){const x=FW/2,y=FY0+200;RUN.tele.push({k,x,y,t:T,go:()=>{placed.push({id:++pid,type:'bumper',x,y,o:1,age:0,life:1e9,hit:0,mesh:null,mega:true,hp:RG.blockHP+UP(),rgBlock:true});sfx('place',x);addFx('wave',x,y,IT.bumper.r+60,'',IT.bumper.c)}})}
  else if(k==='rusher'){RUN.tele.push({k,x:0,y:0,t:tl||T,go:()=>{RUN.rushT=RG.rush.t+(UP()>=1?.5:0);RULE.reach=RG.rush.reach;slide(200,900,.3,'sawtooth',.07)}})}
  else if(k==='sniper'){const tx=FW/2+(P[0].x>FW/2?-1:1)*rnd(30,80);const t={k,x:0,y:0,tx,t:RG.snipe.tele,go:()=>snipeFire(t)};RUN.tele.push(t)}
  else if(k==='thief'){RUN.steal=RG.steal.t*(1-.08*UP());RUN.stealMax=RUN.steal;RULE.reach=RG.steal.reach}
  else if(k==='charger'){RUN.tele.push({k,x:0,y:0,t:T,go:()=>{RUN.sk.charge=RG.chargeT*Math.pow(.8,UP());const b=P[1];if(b.pw)return;b.pw=true;addFx('wave',b.x,b.y,110,'',AURA);sfx('pwr')}})}}

/* JUMPER のジャンプ台の 3D：先に作って色を変える（台も上の絵も SKILLS.jumper.c に） */
function enemyJumpMesh(it){if(!has3D||!meshes.make)return;const m=meshes.make.jump();m.position.set(wx(it.x),0,wz(it.y));m.rotation.y=Math.PI;
  for(const c of m.children)if(c.material&&c.material.color)c.material.color.set(SKILLS.jumper.c); // 台と上の絵（絵は色を掛ける）
  scene.add(m);it.mesh=m}

/* ---- 入力 ---- */
const _pdown=pdown;
const PL_TRAY={x:420,y:FY1+20,w:96,h:76},PL_BTN={x:FW/2-90,y:MID+168,w:180,h:52};
function openList(mode='run'){if(state==='rg_list')return;RUN.listBack=state;RUN.listMode=mode;RUN.listPg=0;state='rg_list';RUN.t=0;beep(880,.04)}
pdown=function(id,x,y){
  if(RUN.on&&(state==='play'||state==='pause'||state==='goal')&&inR(local(0,x,y),PL_TRAY)){openList();return} // 自分のトレイのパークのアイコンを触ると一覧
  if(!state.startsWith('rg_'))return _pdown(id,x,y);
  const l=local(0,x,y);unlock();
  if(state==='rg_title'){if(inR(l,T_START))newRun();else if(inR(l,T_PERK))openList('all');else if(inR(l,T_BACK)){beep(660,.05);setTimeout(()=>{location.href='./'},80)}return}
  if(state==='rg_intro'){if(RUN.t>.4)startMatch();return}
  if(state==='rg_res'){if(RUN.t<resWait())return;
    if(RUN.res==='lose'){state='rg_end';RUN.t=0;return}
    if(STAGES[RUN.stage].k==='boss'){bossOff();placed.forEach(drop);placed=[];const b=best();saveBest(Object.assign(b,{clears:(b.clears||0)+1}));_seq([523,659,784,1047,0,1047,1319,1568,2093],.1,'square',.07)}
    if(RUN.loop>0&&STAGES[RUN.stage].k==='zako'){openPick('mini');return} // エンドレスのザコのあとは小報酬（Lv UP 2枚から1つ）
    openPick(STAGES[RUN.stage].k==='boss'?'boss':'normal');return}
  if(state==='rg_list'){if(RUN.t<.2)return;listTap(l);return}
  if(state==='rg_pick'){if(RUN.t<.5)return;if(inR(l,PK_BTN)){openList();return}if(inR(l,RR_BTN)){reroll();return}if(inR(l,SK_BTN)){skipReward();return}for(let k=0;k<RUN.cards.length;k++)if(inR(l,CARD(k))){takeCard(k);return}return}
  if(state==='rg_end'){if(RUN.t<1)return;
    if(inR(l,END_COPY)){copyText(runReport(),ok=>{RUN.copied=ok?1:2;if(!ok)showReportBox();beep(ok?880:300,.06)});return}
    if(inR(l,END_TTL)){const b=best();if(RUN.res==='lose')saveBest(Object.assign(b,{best:Math.max(b.best||0,RUN.reached),wins:Math.max(b.wins||0,RUN.wins),loop:Math.max(b.loop||0,RUN.loop)}));RUN.copied=0;toTitle();beep(660,.06)}return}
};
const resWait=()=>BOSS.on&&RUN.res==='win'?2.6:1.2;

/* ---- 描画 ---- */
const T_START={x:150,y:MID-36,w:300,h:88},T_PERK={x:150,y:MID+66,w:300,h:64},T_BACK={x:150,y:MID+146,w:300,h:58};
const _drawAll=drawAll;
drawAll=function(){_drawAll();g.save();try{overlay()}finally{g.restore()}};
function drawCard(c,r){const k=c.k,P0=PASS[k],L=LANES[c.ln||laneOf(k)],cx=r.x+r.w/2,own=RUN.pass.includes(k),n0=own?(RUN.lv[k]||1):0,n1=n0+1,up=own&&P0.st;
  pbox(r.x,r.y,r.w,r.h,c.rare?(blink(3)?YEL:'#ff66ff'):L.c,c.rare?'#1a0c1a':'#0c0c14');
  g.fillStyle=L.c;g.fillRect(r.x+4,r.y+4,r.w-8,34);ptext(L.n,cx,r.y+22,19,'#fff',DOT); // 系統の色帯
  if(c.rare)ptext('RARE',cx,r.y+50,13,blink(3)?YEL:'#ff66ff');
  passIcon(k,cx,r.y+(c.rare?88:80),54,false,P0.st?n1:1,RUN.favPick);
  if(up)ptext('Lv'+n0+' → '+n1,cx,r.y+124,13,YEL);
  ptext(P0.n,cx,r.y+150,P0.n.length>7?15:18,'#fff',DOT);
  const nv=NUMS[k];let y=r.y+182;
  if(nv){const v0=nv[1](n0);ptext(nv[0],cx,y,12,'#aaa',DOT);ptext((up||k==='mekura'||k==='jitan'?v0+' → ':'')+nv[1](n1),cx,y+22,up?13:16,'#ffe27a',PIX);y+=52} // 取ると何が変わるか
  const d=k==='fav'?[IT[RUN.favPick].n,P0.d[1]]:P0.d;d.forEach((t,m)=>ptext(t,cx,y+m*22,12,'#ddd',DOT));
  if(k==='fav')spr(RUN.favPick,cx,r.y+r.h-58,36,-1);
  const sy=synWith(k);if(sy)ptext('★ '+PASS[sy].n,cx,r.y+r.h-20,14,'#ffd36a',DOT)} // 持っているパークと相性
function heart(x,y,on,c){sq(x,y,22,'#000');sq(x,y,16,on?c:'#333');if(on)sq(x-4,y-4,6,'#fff')}
const pcol=(k,fav)=>k==='fav'?IT[fav||RUN.fav].c:PASS[k].c; // ひいきはアイテムの色
function passIcon(k,x,y,s,lit,n=1,fav){const P0=PASS[k],c=pcol(k,fav);pbox(x-s/2,y-s/2,s,s,lit?(blink(10)?'#fff':YEL):c,'#111');ptext(P0.ic,x,y+2,s*.45,lit?'#fff':c);
  if(n>1){g.fillStyle='#000';g.fillRect(x+s/2-s*.42,y+s/2-s*.36,s*.5,s*.4);ptext(String(n),x+s/2-s*.17,y+s/2-s*.14,Math.max(8,s*.28),'#fff')}} // 右下＝重ねた数
/* ---- パーク一覧（試合中・報酬画面から）とパーク図鑑（タイトルから）：ページ送りつき ---- */
const LB_PREV={x:30,y:FY1-96,w:150,h:64},LB_CLOSE={x:FW/2-80,y:FY1-96,w:160,h:64},LB_NEXT={x:FW-180,y:FY1-96,w:150,h:64},LB_TOP=FY0+124,LB_BOT=FY1-112;
function listEntries(){const E=[];
  if(RUN.listMode==='all'){ // 図鑑：実装済みのパークをすべて
    const row=k=>{const P0=PASS[k],own=RUN.on&&RUN.pass.includes(k);E.push({t:'perk',k,n:1,name:P0.n+(P0.st?'（重ねがけ）':''),c:P0.c,
      txt:k==='fav'?'アイテム1種がよく出る（3倍）':P0.d.join(''),txt2:P0.st&&FXT_P[k]?(t=>t.length>24?'Lv1：'+FXT_P[k](1):t)('Lv1：'+FXT_P[k](1)+'　Lv2：'+FXT_P[k](2)):'',own})};
    for(const ln of LORDER){const ks=PKEYS.filter(k=>laneOf(k)===ln).sort((a,b)=>(PASS[a].rare?1:0)-(PASS[b].rare?1:0));E.push({t:'head',s:LANES[ln].n+'　'+ks.length,c:LANES[ln].c});ks.forEach(row)}return E}
  E.push({t:'head',s:'YOU  '+RUN.pass.length,c:COL[0]});if(!RUN.pass.length)E.push({t:'none'});
  RUN.pass.forEach(k=>{const n=RUN.lv[k]||1,P0=PASS[k];E.push({t:'perk',k,n,name:P0.n+(P0.st?'  Lv'+n:'')+(P0.rare?'  RARE':''),c:pcol(k),txt:FXT_P[k]?FXT_P[k](n):''})});
  if(RUN.on&&STAGES[RUN.stage].k!=='boss'){const C=RG.cost,v=powOf(curP());E.push({t:'head',s:'ENEMY  POWER '+fmtN(v)+'  HP '+fmtN(hpMaxFor()),c:powCol(v)});E.push({t:'text',s:'GUARD '+fmtN(duraFor())+'（受けた C の合計がこれを超えると '+RG.dura.stun+'秒スタン）'});
    E.push({t:'text',s:'動き d'+curD().toFixed(2)+(RUN.E&&RUN.E.quirk?'・'+QUIRK[RUN.E.quirk].n:'')+'　P '+(Math.round(curP()*10)/10)});
    if(RUN.skills.length)E.push({t:'text',s:'技 '+RUN.skills.map(q=>SKILLS[q].n).join(',')+(UP()?'（強化 +'+UP()+'）':'')});
    RUN.epass.forEach(k=>{const n=RUN.elv[k]||1;E.push({t:'perk',k,n,name:PASS[k].n+'  Lv'+n,c:PASS[k].c,txt:FXT_E[k]?FXT_E[k](n):''})})}
  return E}
const entH=e=>e.t==='head'?52:e.t==='text'||e.t==='none'?34:e.txt2?94:74;
function listPages(){const pages=[[]];let h=0;for(const e of listEntries()){const eh=entH(e);if(h+eh>LB_BOT-LB_TOP&&pages[pages.length-1].length){pages.push([]);h=0}pages[pages.length-1].push(e);h+=eh}return pages}
function drawList(){dim(.9);const pages=listPages(),pg=clamp(RUN.listPg|0,0,pages.length-1);RUN.listPg=pg;
  frame(0,()=>{ptext(RUN.listMode==='all'?'パーク図鑑':'PERKS',FW/2,FY0+66,RUN.listMode==='all'?28:28,YEL,RUN.listMode==='all'?DOT:PIX);let y=LB_TOP;
    for(const e of pages[pg]){
      if(e.t==='head'){ptext(e.s,36,y+22,15,e.c,/[^\x00-\x7f]/.test(e.s)?DOT:PIX,'left');g.fillStyle='#333';g.fillRect(36,y+40,FW-72,3)}
      else if(e.t==='text'){ptext(e.s,40,y+16,16,'#ccc',DOT,'left')}
      else if(e.t==='none'){ptext('なし',60,y+16,17,'#666',DOT,'left')}
      else{passIcon(e.k,64,y+30,48,false,e.n);ptext(e.name,102,y+16,20,e.c,DOT,'left');ptext(e.txt,102,y+46,16,'#ddd',DOT,'left');if(e.txt2)ptext(e.txt2,102,y+72,14,'#999',DOT,'left');if(e.own)ptext('所持',FW-40,y+16,14,YEL,DOT,'right')}
      y+=entH(e)}
    if(pages.length>1){ptext((pg+1)+' / '+pages.length,FW/2,LB_CLOSE.y-24,14,'#aaa');
      if(pg>0){pbox(LB_PREV.x,LB_PREV.y,LB_PREV.w,LB_PREV.h,'#fff');ptext('◀ まえ',LB_PREV.x+LB_PREV.w/2,LB_PREV.y+33,20,'#fff',DOT)}
      if(pg<pages.length-1){pbox(LB_NEXT.x,LB_NEXT.y,LB_NEXT.w,LB_NEXT.h,'#fff');ptext('つぎ ▶',LB_NEXT.x+LB_NEXT.w/2,LB_NEXT.y+33,20,'#fff',DOT)}}
    pbox(LB_CLOSE.x,LB_CLOSE.y,LB_CLOSE.w,LB_CLOSE.h,YEL);ptext('もどる',LB_CLOSE.x+LB_CLOSE.w/2,LB_CLOSE.y+33,20,'#fff',DOT)})}
function listTap(l){const n=listPages().length;
  if(inR(l,LB_PREV)&&RUN.listPg>0){RUN.listPg--;beep(880,.03);return}
  if(inR(l,LB_NEXT)&&RUN.listPg<n-1){RUN.listPg++;beep(880,.03);return}
  if(inR(l,LB_CLOSE)||l.v<LB_TOP-40||l.v>LB_BOT){state=RUN.listBack||'rg_title';RUN.listBack=null;beep(660,.04)}}

/* ---- 得点システムの表示 ---- */
const MATCH_ST=()=>state==='play'||state==='goal'||state==='pause';
/* パックの枠：黄色固定・一番上のレイヤー。トリックの印は枠のまわりの小さな四角（バンク＝水色・ポスト＝白・空中＝橙・ロング＝緑） */
function drawPuckRing(){if(!RUN.on||!MATCH_ST()||puck.boom)return;const x=puck.x,y=puck.y,R=PR+5;
  g.save();g.lineWidth=8;g.strokeStyle='#000';g.beginPath();g.arc(x,y,R,0,7);g.stroke();g.lineWidth=4;g.strokeStyle=YEL;g.stroke();
  const pips=[];if(CS.tr.bank)pips.push('#00ffff');if(CS.tr.post)pips.push('#ffffff');if(puck.air>0)pips.push('#ffaa00');if(CS.tr.long)pips.push('#55ff55');
  pips.forEach((c,j)=>{const a=-Math.PI/2+j*Math.PI/2+clock*1.5,px=x+Math.cos(a)*(R+10),py=y+Math.sin(a)*(R+10);sq(px,py,12,'#000');sq(px,py,8,c)});
  g.restore()}
function drawPops(){for(const o of RUN.pops){const k=o.t/o.life,sc=1+Math.max(0,.5-o.t*3),a=k>.7?1-(k-.7)/.3:1;g.globalAlpha=Math.max(0,a);
    ptext(o.txt,o.x,o.y+o.vy*o.t,Math.round(o.size*sc),o.col,PIX);g.globalAlpha=1}}
/* ゴールの瞬間：数字だけを大きく「100 × 1.7」→「＝ ダメージ」。大きさは HP 比で変わる */
function drawScore(){const s=RUN.sc;if(!s||state!=='goal')return;const t=RUN.scT;
  const oy=BOSS.on&&BOSS.rwT>0?-170:0;g.save();g.translate(0,oy); // NULL の「書き換え」の表示と重なるときは上へ
  try{drawScore0(s,t)}finally{g.restore()}}
function drawScore0(s,t){
  if(s.life){const a=Math.min(1,t*4);g.globalAlpha=a;ptext('LIFE −1',FW/2,MID-60,34,'#ff3355',PIX);g.globalAlpha=1;return}
  const col=tierHex(s.tier!=null?s.tier:CS.tier),ratio=s.total/RUN.hpMax,R=Math.min(ratio,1.2); // 表示の大きさは HP 比（どれだけ削ったか）で決める
  const n=s.tricks.length,per=5; // トリックの加算（1ラウンド中の動きを全部）
  s.tricks.forEach((tk,j)=>{if(t<.08+j*.07)return;const row=Math.floor(j/per),cn=Math.min(per,n-row*per),k=j%per;ptext(tk.n+' +'+tk.v.toFixed(2),FW/2+(k-(cn-1)/2)*118,MID-232+row*24,11,tk.col,PIX)});
  const ft=v=>v>=10?String(Math.round(v)):v.toFixed(1); // T の表記（1.7 のように小数1桁まで）
  if(t>.05){const cs=fmtN(s.cEff),ts=ft(s.T),pulse=1+Math.max(0,.3-(t-.05))*.9; // C と T を別々に、大きく（×系パークは C に掛けたあとの値）
    let sz=(40+R*34)*pulse;const lim=252;sz=Math.min(sz,lim/(Math.max(cs.length,ts.length)*.82));
    g.globalAlpha=Math.min(1,(t-.05)*6);
    ptext('C',FW/2-26-Math.min(lim,cs.length*sz*.82)/2,MID-130-sz*.72,16,col,PIX);ptext('T',FW/2+26+Math.min(lim,ts.length*sz*.82)/2,MID-130-sz*.72,16,'#9fd0ff',PIX);
    ptext(cs,FW/2-26,MID-130,Math.round(sz),col,PIX,'right');ptext('×',FW/2,MID-130,Math.round(sz*.55),'#ffffff',PIX);ptext(ts,FW/2+26,MID-130,Math.round(sz),'#9fd0ff',PIX,'left');g.globalAlpha=1}
  if(t>.35){const p=Math.min(1,(t-.35)*5),sz=Math.round((38+R*40)*(1+Math.max(0,.35-(t-.35))*1.4));
    g.globalAlpha=p;ptext('＝ '+fmtN(s.total),FW/2,MID-30,sz,ratio>=.5?(blink(8)?'#ffffff':col):col,PIX);g.globalAlpha=1;
    if(s.min)ptext('MIN',FW/2+190,MID-30,14,'#ff8888',PIX);
    if(s.kill&&t>.8)ptext('K.O.',FW/2,MID+44,44,blink(6)?'#ffffff':'#ff0055',PIX)}}
/* バトルの結果：どのショットで何点与えたか（C・T・計算で発動したパーク） */
const SHOTN={w:'弱打',m:'打撃',s:'強打',f:'速打',smash:'SMASH',parry:'PARRY',sup:'SUPER',boost:'加速床',jump:'ジャンプ台',bump:'バンパー',expl:'4秒爆発',chip:'侵食',hahen:'破片'};
const CNTN=[['wall','WALL'],['parry','PARRY'],['smash','SMASH'],['stun','STUN'],['item','ITEM']];
function drawResult(w){const all=RUN.shots,tot=all.reduce((a,x)=>a+x.dmg,0),MAXR=8,RH=84;
  const rows=all.length>MAXR?all.slice().sort((a,b)=>b.dmg-a.dmg).slice(0,MAXR):all;
  ptext(w?(BOSS.on?'NULL DEFEATED!':'STAGE CLEAR!'):'GAME OVER',FW/2,FY0+52,w?34:40,w?YEL:'#ff0055');
  ptext('TOTAL '+fmtN(tot),FW/2,FY0+104,24,'#ffffff',PIX);ptext('SHOTS '+all.length+'   HP '+fmtN(RUN.hpMax),FW/2,FY0+138,15,'#bbbbbb',PIX);
  if(RUN.mst)ptext(CNTN.map(([k,n])=>n+' '+RUN.mst[k]).join('  '),FW/2,FY0+168,13,'#9fd0ff',PIX);
  if(!all.length){ptext('ダメージなし',FW/2,FY0+290,26,'#888',DOT)}
  else{const y0=FY0+206;ptext('SHOT',40,y0,13,'#888',PIX,'left');ptext('C',290,y0,15,'#ffffff',PIX,'right');ptext('T',402,y0,15,'#9fd0ff',PIX,'right');ptext('DAMAGE',562,y0,13,'#888',PIX,'right');
    rows.forEach((x,k)=>{const y=y0+24+k*RH;g.fillStyle='#16161e';g.fillRect(30,y-8,540,RH-6)
      const tc=tierHex(x.tier||0);ptext(SHOTN[x.kind]||x.kind,40,y+16,22,tc,DOT,'left');
      ptext(fmtN(x.cEff),290,y+16,22,x.mm!==1?'#e0b0ff':'#ffffff',PIX,'right');ptext(x.T.toFixed(2),402,y+16,22,'#9fd0ff',PIX,'right');
      ptext(fmtN(x.dmg),562,y+16,26,x.kill?(blink(6)?'#ffffff':'#ff0055'):tc,PIX,'right');
      let cx=40;for(const tk of x.tricks){const t2=tk.n+'+'+tk.v.toFixed(2).replace(/^0/,'');if(cx+t2.length*11>560)break;ptext(t2,cx,y+42,11,tk.col,PIX,'left');cx+=t2.length*11+12} // トリック（T の中身）
      if(x.mm!==1)ptext('C '+fmtN(x.c)+' ×'+(x.mm<10?x.mm.toFixed(2):fmtN(x.mm))+'（'+x.mnote.map(m=>m.n).join('・')+'）',40,y+64,14,'#c9a0ff',DOT,'left'); // ×系パークは C を N 倍した形で
      x.perks.slice(0,6).forEach((k2,j)=>passIcon(k2,548-j*28,y+62,24,false,RUN.lv[k2]||1)); // 計算で発動したパーク
    });
    if(all.length>MAXR)ptext('ほか '+(all.length-MAXR)+' 本（上位'+MAXR+'本を表示）',FW/2,y0+24+MAXR*RH+14,15,'#888',DOT)}}
/* ---- ラン終了：記録（コピーして貼れるレポート）と L ごとの最大火力 ---- */
function loopStats(){const out=[];for(const m of RUN.log){const L=m.loop,o=out[L]=out[L]||{L,max:0,maxKind:'',hpZ:0,hpE:0,maxZ:0,maxE:0,m:0};o.m++;
    for(const x of m.shots){if(x.dmg>o.max){o.max=x.dmg;o.maxKind=SHOTN[x.kind]||x.kind}if(m.kind==='zako')o.maxZ=Math.max(o.maxZ,x.dmg);else o.maxE=Math.max(o.maxE,x.dmg)}
    if(m.kind==='zako')o.hpZ=m.hpMax;else if(m.kind==='elite')o.hpE=m.hpMax}
  return out.filter(Boolean)}
function runTotals(){const t={wall:0,parry:0,smash:0,stun:0,item:0,goals:0,lost:0,shots:0,dmg:0,max:0};for(const m of RUN.log){for(const k of ['wall','parry','smash','stun','item','goals','lost'])t[k]+=m.cnt[k]||0;for(const x of m.shots){t.shots++;t.dmg+=x.dmg;t.max=Math.max(t.max,x.dmg)}}return t}
const num=v=>v>=1000?Math.round(v)+'('+fmtN(v)+')':Math.round(v*10)/10;
function runReport(){const L=[],T=runTotals(),ls=loopStats();
  L.push('[ROGUE RUN v'+VER+'] '+(RUN.res==='win'?'CLEAR':'GAME OVER')+'  LOOP '+(RUN.loop||0)+'  WIN '+RUN.wins+'  試合 '+RUN.log.length+'  START '+(RUN.startPerk?PASS[RUN.startPerk].n:'-'));
  L.push('合計: 与ダメージ '+num(T.dmg)+' / 最大 '+num(T.max)+' / ショット '+T.shots+' / 自ゴール '+T.goals+' / 被ゴール '+T.lost+' / 壁 '+T.wall+' / パリィ '+T.parry+' / スマッシュ '+T.smash+' / スタン '+T.stun+' / アイテム '+T.item);
  L.push('最終パーク: '+RUN.pass.map(k=>PASS[k].n+(PASS[k].st?'Lv'+(RUN.lv[k]||1):'')).join('・'));
  {const g=[];if(pl('nenrin'))g.push('年輪 ×'+nenK(pl('nenrin')).toFixed(1));if(pl('tanren'))g.push('鍛錬 スマッシュ'+RUN.gr.smash+'回 C+'+Math.round(tanC(pl('tanren'))));if(pl('mikiri'))g.push('見切り パリィ'+RUN.gr.parry+'回 C+'+Math.round(mikC(pl('mikiri'))));if(g.length)L.push('成長: '+g.join(' / '))}
  L.push('');L.push('## L ごとの最大火力（L, ザコ最大, 強敵最大, 最大(ショット), ザコHP, 強敵HP, 最大÷強敵HP）');
  for(const o of ls)L.push('L'+o.L+', '+num(o.maxZ)+', '+num(o.maxE)+', '+num(o.max)+'('+o.maxKind+'), '+(o.hpZ||'-')+', '+(o.hpE||'-')+', '+(o.hpE?(o.max/o.hpE).toFixed(2):'-'));
  L.push('');L.push('## 試合ごと');let prev='';
  for(const m of RUN.log){const c=m.cnt,tot=m.shots.reduce((a,x)=>a+x.dmg,0);
    L.push('#'+m.no+' L'+m.loop+' '+{zako:'ザコ',elite:'強敵',boss:'NULL'}[m.kind]+' '+m.enemy+' d'+m.d+' PWR'+m.pow+' HP '+m.hpMax+' → '+(m.win?'勝':'負')+'  与ダメ '+num(tot)+' / ライフ '+m.life);
    L.push('  壁'+c.wall+' パリィ'+c.parry+' スマッシュ'+c.smash+' スタン'+c.stun+' アイテム'+c.item+' 自ゴール'+c.goals+' 被ゴール'+c.lost+' 最大ラリー'+c.rallyMax);
    if(m.perks!==prev){L.push('  パーク: '+m.perks);prev=m.perks}
    for(const x of m.shots.slice().sort((a,b)=>b.dmg-a.dmg).slice(0,6))L.push('  - '+(SHOTN[x.kind]||x.kind)+(x.T>0?' C'+num(x.c)+' ×T'+x.T.toFixed(2):'（ブレイク・接触の合計）')+' ＝ '+num(x.dmg)+(x.kill?' K.O.':'')+'  (ラリー'+x.rally+(x.tricks.length?' '+x.tricks.join(' '):'')+(x.perks.length?' | '+x.perks.map(k=>PASS[k]?PASS[k].n:k).join('・'):'')+')');
    if(m.shots.length>6)L.push('  （ほか '+(m.shots.length-6)+' 本）')}
  return L.join('\n')}
function copyText(t,done){const fb=()=>{try{const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;left:0;top:0;opacity:0';document.body.appendChild(a);a.focus();a.select();const ok=document.execCommand('copy');a.remove();done(ok)}catch(e){done(false)}};
  try{navigator.clipboard.writeText(t).then(()=>done(true),fb)}catch(e){fb()}}
function showReportBox(){const t=runReport(),d=document.createElement('div');d.style.cssText='position:fixed;inset:0;z-index:99;background:#000d;display:flex;flex-direction:column;padding:12px';
  d.innerHTML='<textarea readonly style="flex:1;font:13px monospace;background:#111;color:#fff"></textarea><button style="font:20px sans-serif;padding:14px;margin-top:8px">閉じる</button>';d.firstChild.value=t;d.lastChild.onclick=()=>d.remove();document.body.appendChild(d);d.firstChild.focus();d.firstChild.select()}
const END_COPY={x:36,y:0,w:250,h:70},END_TTL={x:314,y:0,w:250,h:70};
function drawEnd(w){const T=runTotals(),ls=loopStats(),Y=FY0;END_COPY.y=END_TTL.y=Y+900;
  ptext(w?'ALL CLEAR!':'GAME OVER',FW/2,Y+46,40,w?YEL:'#ff0055');
  ptext('LOOP '+(RUN.loop||0)+'   WIN '+RUN.wins+'   MATCH '+RUN.log.length,FW/2,Y+92,22,'#fff');
  RUN.pass.slice(0,20).forEach((k,j)=>passIcon(k,FW/2+((j%10)-(Math.min(RUN.pass.length,10)-1)/2)*54,Y+142+Math.floor(j/10)*54,42,false,RUN.lv[k]||1));
  // グラフ：L ごとの最大火力（棒）と、その周の強敵の HP（赤い線）。縦は対数
  const cx0=70,cx1=560,cy0=Y+290,cy1=Y+560;ptext('MAX DAMAGE / LOOP',FW/2,Y+262,17,'#ffffff');
  g.fillStyle='#10101a';g.fillRect(cx0-40,cy0-8,cx1-cx0+48,cy1-cy0+46);
  if(ls.length){let hi=1,lo=1e9;for(const o of ls){hi=Math.max(hi,o.max,o.hpE||0);if(o.max>0)lo=Math.min(lo,o.max);if(o.hpE)lo=Math.min(lo,o.hpE)}
    const lh=Math.log10(hi*1.4),ll=Math.max(0,Math.floor(Math.log10(Math.max(1,lo))-.3)),yv=v=>cy1-(Math.max(0,Math.log10(Math.max(1,v))-ll)/Math.max(.5,lh-ll))*(cy1-cy0-20);
    for(let e=Math.ceil(ll);e<=Math.floor(lh);e++){const y=yv(Math.pow(10,e));g.fillStyle='#2a2a3a';g.fillRect(cx0-4,y,cx1-cx0+8,2);ptext(fmtN(Math.pow(10,e)),cx0-8,y,11,'#777',PIX,'right')}
    const n=ls.length,bw=Math.min(54,(cx1-cx0)/n*.62),st=(cx1-cx0)/n;
    ls.forEach((o,k)=>{const x=cx0+st*(k+.5),y=yv(o.max);g.fillStyle='#000';g.fillRect(x-bw/2-3,y-3,bw+6,cy1-y+6);g.fillStyle='#3a9bff';g.fillRect(x-bw/2,y,bw,cy1-y);
      ptext(fmtN(o.max),x,y-13,n>8?10:13,'#fff',PIX);ptext('L'+o.L,x,cy1+20,n>8?11:14,'#ccc',PIX)});
    g.strokeStyle='#ff4466';g.lineWidth=4;g.beginPath();let st0=false;ls.forEach((o,k)=>{if(!o.hpE)return;const x=cx0+st*(k+.5),y=yv(o.hpE);if(!st0){g.moveTo(x,y);st0=true}else g.lineTo(x,y)});g.stroke();
    ls.forEach((o,k)=>{if(!o.hpE)return;const x=cx0+st*(k+.5),y=yv(o.hpE);g.fillStyle='#000';g.fillRect(x-8,y-8,16,16);g.fillStyle='#ff4466';g.fillRect(x-5,y-5,10,10)});
    ptext('■ 最大火力',cx0+10,cy0+6,12,'#3a9bff',DOT,'left');ptext('■ 強敵 HP',cx0+120,cy0+6,12,'#ff4466',DOT,'left')}
  else ptext('ショットなし',FW/2,cy0+110,22,'#888',DOT);
  const L1=22;let y=Y+620;ptext('最大ダメージ '+fmtN(T.max)+'   与ダメージ合計 '+fmtN(T.dmg),FW/2,y,L1,'#ffee88',PIX);
  y+=44;ptext('WALL '+T.wall+'  PARRY '+T.parry+'  SMASH '+T.smash,FW/2,y,19,'#9fd0ff',PIX);
  y+=38;ptext('STUN '+T.stun+'  ITEM '+T.item+'  GOAL '+T.goals+'/'+T.lost,FW/2,y,19,'#9fd0ff',PIX);
  y+=44;ptext('SHOTS '+T.shots,FW/2,y,16,'#999',PIX);
  const bt=(b,t,c)=>{pbox(b.x,b.y,b.w,b.h,c);ptext(t,b.x+b.w/2,b.y+b.h/2+2,20,'#fff',DOT)};
  bt(END_COPY,RUN.copied===1?'コピーした！':RUN.copied===2?'長押しでコピー':'結果をコピー','#3a9bff');bt(END_TTL,'タイトルへ','#888');
  ptext('コピーして貼ると、試合ごとの内訳を分析できる',FW/2,Y+984,13,'#888',DOT)}
/* 敵の名前・HP・強さ（上の帯。画面の上から見て正しい向き） */
function drawTop(){if(!RUN.on||!(MATCH_ST()||state==='rg_res'))return;const boss=BOSS.on,e=RUN.enemy,st=STAGES[RUN.stage];
  RUN.hpShow+=(RUN.hp-RUN.hpShow)*.12;if(Math.abs(RUN.hpShow-RUN.hp)<.5)RUN.hpShow=RUN.hp;
  if(!boss){g.fillStyle='#000';g.fillRect(-40,-40,FW+80,FY0-26+40);
    ptext(e?e.n:st.n,28,36,e&&e.n.length>6?20:24,e?e.c:'#ffffff',PIX,'left');
    ptext((RUN.loop?'LOOP '+RUN.loop+'・':'')+(epiOf()?epiOf()+'・':'')+diffName(curD())+(RUN.E&&RUN.E.quirk&&!epiOf()?'・'+QUIRK[RUN.E.quirk].n:''),28,76,14,'#bbbbbb',DOT,'left');
    RUN.epass.slice(0,6).forEach((k,j)=>passIcon(k,250+j*34,84,28,false,RUN.elv[k]||1));
    {const v=powOf(curP());ptext('PWR '+fmtN(v),FW-24,86,13,powCol(v),PIX,'right')}}
  else{g.fillStyle='#000';g.fillRect(228,14,FW-228+40,50)}
  const x=236,y=22,w=FW-236-24,h=34,r=RUN.hpMax>0?clamp(RUN.hp/RUN.hpMax,0,1):0,rs=RUN.hpMax>0?clamp(RUN.hpShow/RUN.hpMax,0,1):0;
  g.fillStyle='#000';g.fillRect(x-4,y-4,w+8,h+8);g.fillStyle='#444';g.fillRect(x-2,y-2,w+4,h+4);g.fillStyle='#150008';g.fillRect(x,y,w,h);
  g.fillStyle='#ffffff';g.fillRect(x,y,Math.round(w*rs),h); // 減った分は白く残って縮む
  g.fillStyle=r>.5?'#ff2255':r>.25?'#ff8800':(blink(6)?'#ffee00':'#ff8800');g.fillRect(x,y,Math.round(w*r),h);
  g.fillStyle='rgba(255,255,255,.25)';g.fillRect(x,y,Math.round(w*r),6);
  if(boss){g.fillStyle='#000';for(const f of [1/3,2/3])g.fillRect(x+Math.round(w*f)-1,y,3,h)} // NULL の段階の境目（66%・33%）
  if(RUN.hpFlash>0){g.fillStyle='rgba(255,255,255,'+(RUN.hpFlash*.5)+')';g.fillRect(x,y,w,h)}
  ptext(fmtN(RUN.hp)+' / '+fmtN(RUN.hpMax),x+w/2,y+h/2+2,15,'#ffffff',PIX);
  { // 敵のマレットの耐久ゲージ（受けた C がたまる。満タンでスタン）
    const st=P[1].stun>0&&RUN.durFlash>0,dr=RUN.durMax>0?clamp(RUN.dur/RUN.durMax,0,1):0,gy=y+h+3;
    ptext('GUARD',x-8,gy+4,9,'#66ccff',PIX,'right');
    g.fillStyle='#000';g.fillRect(x-2,gy-2,w+4,8);g.fillStyle='#0a1a30';g.fillRect(x,gy,w,4);
    g.fillStyle=st?(blink(10)?'#ffffff':'#66ccff'):dr>.8?(blink(8)?'#ffffff':'#4aa8ff'):'#4aa8ff';g.fillRect(x,gy,Math.round(w*(st?1:dr)),4)}}
/* 自分のトレイ：ライフ（7）・C の砥石ゲージ */
function drawMyTray(){if(!RUN.on||!(MATCH_ST()||state==='rg_res'))return;
  frame(0,()=>{g.fillStyle='#000';g.fillRect(14,FY1+26,102,86);
    for(let k=0;k<SC.life.max;k++){const x=28+(k%4)*24,y=FY1+42+Math.floor(k/4)*24,on=k<RUN.life;sq(x,y,21,'#000');sq(x,y,15,on?COL[0]:'#333');if(on)sq(x-3,y-3,5,'#fff')}
    const t=CS.c>0?CS.tier:0,col=tierHex(t);ptext('C '+(CS.c>0?fmtN(CS.c):'-'),16,FY1+86,12,CS.c>0?col:'#777',PIX,'left');
    for(let i=0;i<7;i++){g.fillStyle='#000';g.fillRect(15+i*14,FY1+94,14,14);g.fillStyle=(CS.c>0&&i<=t)?TCOL[i]:'#333';g.fillRect(16+i*14,FY1+95,12,12)}
    if(CS.tier>=7){g.fillStyle=tierCol(7);g.fillRect(16,FY1+95,96,3)}})}

function overlay(){
  const inMatch=MATCH_ST();
  if(RUN.on&&(inMatch||state==='rg_res')){
    drawTop();drawMyTray();
    frame(0,()=>{const n=RUN.pass.length,cols=n<=2?2:n<=6?3:4,s=cols===2?38:cols===3?26:19,gp=s+3,rows=Math.ceil(Math.min(n,12)/cols),y0=FY1+56-(rows-1)*gp/2; // 自分のパーク（多いときは小さく並べる。12個まで）
      RUN.pass.slice(0,12).forEach((k,j)=>passIcon(k,426+s/2+(j%cols)*gp,y0+Math.floor(j/cols)*gp,s,(RUN.pfl[k]||0)>0,RUN.lv[k]||1));if(n>12)ptext('+'+(n-12),500,FY1+100,12,'#fff');if(RUN.double){ptext('×2',412,FY1+100,16,blink(6)?YEL:'#ff0055')}});
    // 強敵の技の前兆・耐久
    for(const t of RUN.tele){const a=1-t.t/RG.tele,onE=t.k==='charger'||t.k==='rusher'||t.k==='sniper';
      if(t.k==='sniper'){const dx=t.tx-puck.x,dy=FY1+40-puck.y,d=Math.hypot(dx,dy);for(let j=1;j<26;j++){const q=j/26,x=puck.x+dx*q,y=puck.y+dy*q;if(((j+Math.floor(clock*16))%4)!==0){sq(x,y,14,'#000');sq(x,y,9,blink(10)?'#ffffff':SKILLS.sniper.c)}}} // 予告線
      if(onE){const b=P[1],c=t.k==='charger'?AURA:SKILLS[t.k].c;for(let j=0;j<14;j++){const an=j/14*6.2832+clock*6;sq(b.x+Math.cos(an)*(mrOf(1)+16),b.y+Math.sin(an)*(mrOf(1)+16),8,blink(10)?'#fff':c)}}
      else if(!onE){const c=t.k==='jumper'?SKILLS.jumper.c:IT.bumper.c,R=60-a*20;for(let j=0;j<16;j++){const an=j/16*6.2832;if(blink(8))sq(t.x+Math.cos(an)*R,t.y+Math.sin(an)*R,8,c)}}
      if(blink(6))ptext('!',onE?P[1].x:t.x,(onE?P[1].y:t.y)-70,24,YEL)}
    if(RUN.steal>0&&P[0].box.on){const bx=P[0].box;ring(bx.x,bx.y,46,RUN.steal*GRACE/RUN.stealMax,'#c0ff33');if(blink(6))ptext('!',P[1].x,P[1].y-70,24,YEL)}
    if(RUN.rushT>0&&blink(8)){const b=P[1];for(let j=0;j<8;j++){const an=j/8*6.2832;sq(b.x+Math.cos(an)*(mrOf(1)+10),b.y+Math.sin(an)*(mrOf(1)+10),6,SKILLS.rusher.c)}}
    for(const it of placed)if(it.aim&&!it.dead){const a=boostDir(it.o,it.x,it.y),c=it.o?COL[1]:COL[0];for(let j=0;j<3;j++){const t=((clock*2+j/3)%1),x=it.x+a.dx*(20+t*44),y=it.y+a.dy*(20+t*44);sq(x,y,8,'#000');sq(x,y,5,c)}} // ジャンプ台の向き（流れる点）
    if(!BOSS.on)for(const it of placed)if(it.rgBlock&&!it.dead)for(let j=0;j<it.hp;j++){sq(it.x-12+j*12,it.y-50,10,'#000');sq(it.x-12+j*12,it.y-50,6,'#cc88ff')}
  }
  if(state==='rg_title'){dim(.7);frame(0,()=>{pbox(36,MID-280,FW-72,560,'#ff0055');ptext('AIR HOCKEY',FW/2,MID-222,22,'#999');ptext('ROGUE',FW/2,MID-152,52,YEL);
      ptext('3戦勝ちぬけ・ライフ'+SC.life.max,FW/2,MID-84,20,'#fff',DOT);
      pbox(T_START.x,T_START.y,T_START.w,T_START.h,blink(2)?YEL:'#fff','#1a1a1a');ptext('START',FW/2,T_START.y+T_START.h/2+2,26,'#fff');
      pbox(T_PERK.x,T_PERK.y,T_PERK.w,T_PERK.h,'#ff66ff','#100810');ptext('パーク図鑑',FW/2,T_PERK.y+T_PERK.h/2+2,22,'#fff',DOT);
      pbox(T_BACK.x,T_BACK.y,T_BACK.w,T_BACK.h,'#666');ptext('◀ ふつうのモード',FW/2,T_BACK.y+T_BACK.h/2+2,18,'#ccc',DOT);
      const b=best();if(b.clears)ptext('CLEAR ×'+b.clears+(b.loop?'  LOOP '+b.loop:''),FW/2,MID+232,14,YEL);else if(b.best)ptext('BEST '+b.best+'/3',FW/2,MID+232,14,'#aaa');
      ptext('v'+VER,FW-50,MID+262,10,'#777',PIX,'right')})}
  else if(state==='rg_intro'){dim(.78);const st=STAGES[RUN.stage],e=RUN.enemy;frame(0,()=>{
      ptext(RUN.loop?'ENDLESS  LOOP '+RUN.loop:'STAGE '+(RUN.stage+1)+'/3',FW/2,MID-214-(st.k!=='boss'&&epiOf()?30:0),20,RUN.loop?'#ff0055':'#aaa');
      {const v=powOf(curP()),eo=st.k!=='boss'&&epiOf()?24:0;ptext('POWER',FW/2,MID-176-eo,13,'#999');ptext(fmtN(v),FW/2,MID-140-eo,36,powCol(v));ptext('HP '+fmtN(hpMaxFor()),FW/2,MID-110-eo,15,'#cccccc',PIX)}
      if(st.k!=='boss'&&epiOf())ptext(epiOf(),FW/2,MID-104,24,e?e.c:'#fff',DOT); // 二つ名
      ptext(st.k==='boss'?'NULL':e?e.n:st.n,FW/2,MID-66,40,st.k==='boss'?'#ff0055':e?e.c:'#fff');
      ptext(st.k==='boss'?'ボス・HP '+fmtN(SC.hp.nullHp):(e?e.d:'')+'',FW/2,MID-16,18,'#fff',DOT);
      if(st.k!=='boss')ptext(diffName(curD())+'の動き'+(RUN.E&&RUN.E.quirk?'・'+QUIRK[RUN.E.quirk].n:''),FW/2,e?MID+12:MID-16,18,'#ccc',DOT);
      if(st.k!=='boss'){const n=RUN.epass.length+(UP()?1:0);let j=0;const x0=FW/2-(n-1)*27;
        RUN.epass.forEach(k=>{passIcon(k,x0+j*54,MID+60,42,false,RUN.elv[k]||1);j++});if(UP()){pbox(x0+j*54-21,MID+39,42,42,RUN.enemy.c,'#111');ptext('+'+UP(),x0+j*54,MID+62,16,RUN.enemy.c)}}
      if(RUN.pass.length){ptext('YOU',FW/2,MID+112,13,'#999');const n=Math.min(RUN.pass.length,9);RUN.pass.slice(0,9).forEach((k,j)=>passIcon(k,FW/2+(j-(n-1)/2)*54,MID+154,44,false,RUN.lv[k]||1))}
      if(RUN.loop===0&&RUN.stage===0&&RUN.startPerk&&RUN.pass.includes(RUN.startPerk))ptext('START：'+PASS[RUN.startPerk].n,FW/2,MID+204,18,pcol(RUN.startPerk),DOT);
      if(blink(2))ptext('▶',FW/2,MID+244,24,'#fff',DOT)})}
  else if(state==='rg_res'){const w=RUN.res==='win';if(RUN.t<resWait()-.6&&w&&BOSS.on)return;dim(.86*Math.min(1,RUN.t*3));
    frame(0,()=>{drawResult(w);if(RUN.t>resWait()&&blink(2))ptext('▶',FW/2,FY1-50,28,'#fff',DOT)})}
  else if(state==='rg_pick'){dim(.82);frame(0,()=>{const M=RUN.pickMode,TT={normal:['PASSIVE','ひとつ選ぶ（取るとライフ +2）'],start:['START','最初のパークを選ぶ'],boss:['BONUS','レアからひとつ（ライフ全回復）'],mini:['LEVEL UP','Lv UP をひとつ']}[M]||['PASSIVE',''];
      ptext(TT[0],FW/2,MID-246,26,YEL);ptext(TT[1],FW/2,MID-214,16,'#bbb',DOT);
      RUN.cards.forEach((c,j)=>{const a=Math.min(1,Math.max(0,RUN.t*4-j*.4));if(a<=0)return;g.globalAlpha=a;drawCard(c,CARD(j));g.globalAlpha=1});
      {const b=PK_BTN;pbox(b.x,b.y,b.w,b.h,'#888');ptext('PERKS '+RUN.pass.length,b.x+b.w/2,b.y+b.h/2+2,13,'#fff')}
      if(M==='normal'||M==='start'){const b=RR_BTN,ok=canReroll();pbox(b.x,b.y,b.w,b.h,ok?'#3aa0ff':'#444');ptext(RUN.rerolled?'引き直し済み':'引き直し',b.x+b.w/2,b.y+22,16,ok?'#fff':'#666',DOT);ptext('ライフ −1',b.x+b.w/2,b.y+44,12,ok?'#ff7799':'#555',DOT)}
      if(canSkip()){const b=SK_BTN;pbox(b.x,b.y,b.w,b.h,'#44dd77');ptext('スキップ',b.x+b.w/2,b.y+22,16,'#fff',DOT);ptext('ライフ +3',b.x+b.w/2,b.y+44,12,'#9fffbf',DOT)}
      for(let k=0;k<SC.life.max;k++)heart(FW/2-(SC.life.max-1)*13+k*26,MID+262,k<RUN.life,COL[0])})}
  else if(state==='rg_list')drawList();
  else if(state==='rg_end'){dim(.92);frame(0,()=>drawEnd(RUN.res==='win'))}
  drawPuckRing();drawScore();drawPops();
}
function dim(a){g.fillStyle='rgba(0,0,0,'+a+')';g.fillRect(-40,FY0,FW+80,FL)}

/* ================= 開発者用サンドボックス ================= */
const css=`#sbB{position:fixed;left:calc(6px + env(safe-area-inset-left,0px));top:calc(6px + env(safe-area-inset-top,0px));z-index:50;font:13px "Press Start 2P",monospace;color:#ff0;background:#000;border:2px solid #ff0;padding:10px 10px;opacity:.75}
#sbP{position:fixed;left:0;top:0;bottom:0;width:min(380px,94vw);z-index:49;background:rgba(0,0,0,.88);border-right:2px solid #ff0;color:#fff;font:16px "DotGothic16",monospace;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;padding:46px 8px 40px;display:none}
#sbP details{border-bottom:1px solid #444;padding:2px 0 6px}#sbP summary{font:17px "DotGothic16",monospace;color:#ff0;padding:10px 4px;cursor:pointer;list-style:none}#sbP summary::before{content:"▶ ";color:#888}#sbP details[open]>summary::before{content:"▼ "}#sbP summary::-webkit-details-marker{display:none}
#sbP .r{display:flex;align-items:center;gap:4px;margin:3px 0}#sbP .r span.l{flex:1}#sbP .r span.v{min-width:70px;text-align:right;color:#0ff;font:12px "Press Start 2P",monospace}
#sbP button{font:15px "DotGothic16",monospace;color:#fff;background:#111;border:2px solid #777;padding:7px 9px;margin:3px;touch-action:manipulation;min-width:44px}
#sbP button.on{border-color:#ff0;color:#ff0;background:#332}#sbP .w{display:flex;flex-wrap:wrap}`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
const B=document.createElement('div');B.id='sbB';B.textContent='SB';document.body.appendChild(B);
const PN=document.createElement('div');PN.id='sbP';document.body.appendChild(PN);
for(const el of [B,PN])for(const ev of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','gesturestart'])el.addEventListener(ev,e=>e.stopPropagation(),{passive:true});
let open=false;B.addEventListener('click',()=>{open=!open;PN.style.display=open?'block':'none';B.style.opacity=open?1:.75;if(open)build()});
const fmt=v=>typeof v==='number'?(Math.abs(v)>=100?Math.round(v)+'':(Math.round(v*1000)/1000)+''):String(v);
let REF=[],CUR=null;
/* 項目ごとに開け閉めできる（開いている項目は端末に覚える） */
const SBO=(()=>{try{return JSON.parse(localStorage.getItem('ah_rogue_sb')||'{}')}catch(e){return {}}})();
function h(t,def){const d=document.createElement('details');d.open=SBO[t]!=null?SBO[t]:!!def;d.addEventListener('toggle',()=>{SBO[t]=d.open;try{localStorage.setItem('ah_rogue_sb',JSON.stringify(SBO))}catch(e){}});
  const su=document.createElement('summary');su.textContent=t;d.appendChild(su);PN.appendChild(d);CUR=d}
function wrap(){const w=document.createElement('div');w.className='w';(CUR||PN).appendChild(w);return w}
function btn(par,t,fn,on){const b=document.createElement('button');b.textContent=t;b.addEventListener('click',()=>{unlock();fn();refresh()});par.appendChild(b);if(on)REF.push(()=>b.classList.toggle('on',!!on()));return b}
function row(lab,get,step,set){const r=document.createElement('div');r.className='r';const l=document.createElement('span');l.className='l';l.textContent=lab;const v=document.createElement('span');v.className='v';
  r.append(l,v);if(step){btn(r,'−',()=>set(get()-step));btn(r,'＋',()=>set(get()+step))}(CUR||PN).appendChild(r);REF.push(()=>{v.textContent=fmt(get())})}
function refresh(){for(const f of REF)f()}
setInterval(()=>{if(open)refresh()},250);
const inGame=()=>state==='play'||state==='goal'||state==='pause';
function ensureRun(){if(!RUN.on){RUN.on=true;RUN.pass=RUN.pass||[];RUN.reached=0}}
function goStage(s){ensureRun();RUN.stage=s;pickEnemy();startMatch()}
function build(){PN.innerHTML='';REF=[];CUR=PN;
  {const w=wrap();btn(w,'すべて開く',()=>{for(const d of PN.querySelectorAll('details'))d.open=true});btn(w,'すべて閉じる',()=>{for(const d of PN.querySelectorAll('details'))d.open=false})}
  h('進行',1);{const w=wrap();btn(w,'ザコ戦',()=>goStage(0));btn(w,'強敵戦',()=>goStage(1));btn(w,'ボス戦',()=>goStage(2));btn(w,'新しいラン',()=>newRun());btn(w,'ラン結果の画面',()=>{ensureRun();RUN.res='lose';RUN.t=2;RUN.copied=0;state='rg_end'});btn(w,'タイトル',()=>toTitle())}
  {const w=wrap();btn(w,'いま勝ち',()=>{if(state!=='play')return;RUN.hp=1;if(!(CS.c>0))applyC(SC.c.m,'m');goal(0)});btn(w,'いま負け',()=>{if(state!=='play')return;RUN.life=1;goal(1)})}
  {const w=wrap();const sbPick=m=>{ensureRun();if(state==='rg_pick')return;RUN.sbBack=state;RUN.rerolled=false;makeCards(m);state='rg_pick';RUN.t=1};btn(w,'報酬を引く',()=>sbPick('normal'));btn(w,'ボス後の報酬を引く',()=>sbPick('boss'));btn(w,'Lv UP 報酬を引く',()=>sbPick('mini'));btn(w,'スタートの選択',()=>sbPick('start'))}
  {const w=wrap();btn(w,'エンドレスへ',()=>{ensureRun();RUN.loop=Math.max(1,RUN.loop);RUN.stage=0;pickEnemy();toIntro()});btn(w,'パーク一覧',()=>openList('run'));btn(w,'パーク図鑑',()=>openList('all'))}
  row('周回 LOOP（0＝最初の1周）',()=>RUN.loop,1,v=>{RUN.loop=clamp(v,0,50);if(RUN.loop>0&&RUN.stage>1)RUN.stage=0});
  h('HP');{const w=wrap();btn(w,'自分の HP 無限',()=>{RG.infMe=!RG.infMe},()=>RG.infMe);btn(w,'相手の HP 無限',()=>{RG.infEnemy=!RG.infEnemy},()=>RG.infEnemy)}
  row('自分のライフ',()=>RUN.life,1,v=>{RUN.life=clamp(Math.round(v),1,SC.life.max)});
  row('相手の HP（今）',()=>Math.round(RUN.hp),Math.max(1,Math.round(RUN.hpMax*.1)),v=>{RUN.hp=clamp(Math.round(v),1,RUN.hpMax);RUN.hpShow=RUN.hp;if(BOSS.on)BOSS.hp=clamp(Math.ceil(RUN.hp/RUN.hpMax*3),1,3)});
  row('相手の最大 HP（今）',()=>RUN.hpMax,0,()=>{});
  h('チャクラ（得点）');
  row('今の C',()=>Math.round(CS.c),0,()=>{});row('段階（0赤〜6紫・7虹）',()=>CS.tier,0,()=>{});row('ラリー往復',()=>rally,0,()=>{});
  {const w=wrap();btn(w,'C=紫',()=>{applyC(SC.tier[6],'w')});btn(w,'C=白',()=>{applyC(SC.tier[5],'w')});btn(w,'C=0',()=>{CS.c=0;CS.tier=0});btn(w,'ラリー +5',()=>{rally+=5});
    btn(w,'バンク印',()=>{CS.tr.bank=1});btn(w,'ポスト印',()=>{CS.tr.post=1});btn(w,'ロング印',()=>{CS.tr.long=1})}
  {const L={w:'打撃 弱',m:'打撃 中',s:'打撃 強',f:'打撃 速',smash:'スマッシュ',parry:'パリィ',sup:'スーパー',boost:'加速床',jump:'ジャンプ台',bump:'バンパー'};for(const k in SC.c)row('C '+L[k],()=>SC.c[k],5,v=>SC.c[k]=clamp(v,1,999))}
  {const L={bank:'バンク',bank2:'バンク2回〜',post:'ポスト',air:'空中',long:'ロング',stun:'敵スタン/回',wall:'壁に当たる/回',item:'アイテム使用/回',parry:'パリィ/回',smash:'スマッシュ/回',expl:'4秒爆発',stunNow:'敵スタン中のゴール',brk:'GUARD BREAK 中のゴール'};for(const k in SC.tr)row('T '+L[k],()=>SC.tr[k],.01,v=>SC.tr[k]=clamp(Math.round(v*100)/100,0,5))}
  row('今のラウンド：スタン／壁／アイテム',()=>CR.stun+'/'+CR.wall+'/'+CR.item,0,()=>{});
  row('ラリー倍率の伸び／往復',()=>SC.ral.step,.01,v=>SC.ral.step=clamp(Math.round(v*100)/100,0,1));row('ラリー倍率の上限',()=>SC.ral.max,.5,v=>SC.ral.max=clamp(v,1,20));
  row('＋C 系の周回ごとの伸び',()=>SC.grow.flat,.1,v=>SC.grow.flat=clamp(Math.round(v*10)/10,0,5));row('年輪 1周×Lv の伸び',()=>SC.grow.nen,.05,v=>SC.grow.nen=clamp(Math.round(v*100)/100,0,2));row('鍛錬 1回×Lv の C',()=>SC.grow.tan,.1,v=>SC.grow.tan=clamp(Math.round(v*10)/10,0,20));row('見切り 1回×Lv の C',()=>SC.grow.mik,.5,v=>SC.grow.mik=clamp(v,0,50));
  row('鍛錬で数えたスマッシュ',()=>RUN.gr.smash,10,v=>RUN.gr.smash=clamp(v,0,9999));row('見切りで数えたパリィ',()=>RUN.gr.parry,5,v=>RUN.gr.parry=clamp(v,0,9999));
  row('最低ダメージ（最大HPの割合）',()=>SC.minPct,.01,v=>SC.minPct=clamp(Math.round(v*100)/100,0,1));row('4秒爆発の最低 C',()=>SC.explodeMin,5,v=>SC.explodeMin=clamp(v,1,500));
  row('HP ザコ',()=>SC.hp.zako,10,v=>SC.hp.zako=clamp(v,10,99999));row('HP 強敵の倍率',()=>SC.hp.elite,.1,v=>SC.hp.elite=clamp(Math.round(v*10)/10,.5,10));row('HP NULL',()=>SC.hp.nullHp,50,v=>SC.hp.nullHp=clamp(v,50,999999));
  row('HP 周回の伸び（〜5周）',()=>SC.hp.g1,.05,v=>SC.hp.g1=clamp(Math.round(v*100)/100,1,5));row('HP 周回の伸び（6周〜）',()=>SC.hp.g2,.1,v=>SC.hp.g2=clamp(Math.round(v*100)/100,1,10));row('伸びが変わる周',()=>SC.hp.gN,1,v=>SC.hp.gN=clamp(v,0,50));
  row('カウントのクールタイム 壁（秒）',()=>SC.ccd.wall,.05,v=>SC.ccd.wall=clamp(Math.round(v*100)/100,0,2));row('カウントのクールタイム スマッシュ（秒）',()=>SC.ccd.smash,.05,v=>SC.ccd.smash=clamp(Math.round(v*100)/100,0,2));
  row('ライフの上限',()=>SC.life.max,1,v=>{SC.life.max=clamp(v,1,12);RUN.life=Math.min(RUN.life,SC.life.max)});row('報酬のライフ回復',()=>SC.life.heal,1,v=>SC.life.heal=clamp(v,0,12));
  h('自分のパーク（今の試合にもすぐ反映）');{const w=wrap();for(const k of PKEYS)btn(w,PASS[k].n,()=>{const i=RUN.pass.indexOf(k);if(i>=0)RUN.pass.splice(i,1);else{RUN.pass.push(k);RUN.lv[k]=RUN.lv[k]||1}if(inGame())applyMods()},()=>RUN.pass.includes(k))}
  for(const k of PKEYS.filter(k=>PASS[k].st))row(PASS[k].n+' Lv',()=>RUN.pass.includes(k)?(RUN.lv[k]||1):0,1,v=>{v=clamp(v,0,9);const i=RUN.pass.indexOf(k);if(v<=0){if(i>=0)RUN.pass.splice(i,1);delete RUN.lv[k]}else{if(i<0)RUN.pass.push(k);RUN.lv[k]=v}if(inGame())applyMods()});
  {const w=wrap();for(const k of KEYS.filter(k=>k!=='super'))btn(w,'ひいき:'+IT[k].n,()=>{RUN.fav=k;if(inGame())applyMods()},()=>RUN.fav===k)}
  h('自分の数値（上書き）');
  const ov=(lab,key,def,step,lo,hi)=>row(lab,()=>key==='wt'?WB.t:(P[0][key]!=null?P[0][key]:def),step,v=>{v=clamp(Math.round(v*1000)/1000,lo,hi);RUN.ov[key]=v;if(key==='wt'){WB.t=v;bossField()}else P[0][key]=v});
  ov('マレット半径','mr',MR,5,20,90);ov('打つ速さ倍率','hm',1,.05,.5,2);ov('箱の間隔倍率','boxK',1,.05,.1,3);ov('置物の持続倍率','lifeK',1,.1,.2,5);ov('パリィ受付倍率','parK',1,.1,.1,3);ov('相手ゴール＋幅','wt',0,10,0,150);
  {const w=wrap();btn(w,'上書きを消す',()=>{RUN.ov={};applyMods()})}
  h('相手：戦力と組み直し');
  row('今の相手の POWER',()=>powOf(curP()),0,()=>{});row('今の相手の P',()=>Math.round(curP()*10)/10,0,()=>{});
  row('予算 P を指定',()=>RUN.pOv!=null?RUN.pOv:budget(),2,v=>{RUN.pOv=clamp(v,0,RG.bud.max)});
  {const w=wrap();btn(w,'この予算で組み直す',()=>{if(STAGES[RUN.stage].k==='boss')return;pickEnemy();if(inGame())startMatch()});btn(w,'予算を自動に戻す',()=>{RUN.pOv=null})}
  row('動き d（0よわい 1ふつう 2つよい）',()=>+curD().toFixed(2),.1,v=>{RUN.dOv=clamp(Math.round(v*10)/10,0,2)});{const w=wrap();btn(w,'d を自動に戻す',()=>{RUN.dOv=null})}
  row('マレット最高速の倍率（敵味方）',()=>RG.malletK,.05,v=>{RG.malletK=clamp(Math.round(v*100)/100,.3,1.5);if(inGame())applyMods()});
  row('動き：ふつうになる試合の番号',()=>RG.dFull,1,v=>RG.dFull=clamp(v,1,60));row('動き：そのあと「つよい」まで',()=>RG.dSpan,2,v=>RG.dSpan=clamp(v,1,100));
  row('GUARD の基本値',()=>RG.dura.base,25,v=>RG.dura.base=clamp(v,10,99999));row('GUARD の指数（強さに対して）',()=>RG.dura.exp,.05,v=>RG.dura.exp=clamp(Math.round(v*100)/100,0,2));row('GUARD スタンの秒',()=>RG.dura.stun,.5,v=>RG.dura.stun=clamp(v,.5,20));
  row('GUARD（今・たまった C）',()=>Math.round(RUN.dur),0,()=>{});row('GUARD（今の上限）',()=>RUN.durMax,0,()=>{});
  {const w=wrap();btn(w,'GUARD ほぼ満タン',()=>{RUN.dur=Math.max(0,RUN.durMax-1)});btn(w,'GUARD BREAK',()=>{if(state==='play')guardBreak()});btn(w,'上限を今の強さで計算し直す',()=>{RUN.durMax=duraFor()})}
  h('相手：CPU の数値（今の試合）');
  const cv=(lab,key,step,lo,hi)=>row(lab,()=>LV[lvl][key],step,v=>{v=clamp(Math.round(v*1000)/1000,lo,hi);LV[lvl][key]=v;RUN.cpuOv[key]=v;if(key==='sp')P[1].maxV=v*RG.malletK});
  cv('速さ sp','sp',100,100,4000);cv('反応 re（小さいほど速い）','re',.02,.01,1);cv('狙いのずれ err','err',5,0,150);cv('アイテム間隔 cd','cd',.5,.5,99);cv('打つ力 pw','pw',.05,.5,2.5);cv('追いかけ tr','tr',.05,0,1);
  {const w=wrap();btn(w,'CPU の上書きを消す',()=>{RUN.cpuOv={}})}
  h('相手：強化と技');{const w=wrap();for(const k of ['hard','big','wide','life'])btn(w,PASS[k].n,()=>{const i=RUN.epass.indexOf(k);if(i>=0)RUN.epass.splice(i,1);else{RUN.epass.push(k);RUN.elv[k]=RUN.elv[k]||1}if(inGame())applyMods()},()=>RUN.epass.includes(k))}
  for(const k of ['hard','big','wide','life'])row('敵 '+PASS[k].n+' Lv',()=>RUN.epass.includes(k)?(RUN.elv[k]||1):0,1,v=>{v=clamp(v,0,9);const i=RUN.epass.indexOf(k);if(v<=0){if(i>=0)RUN.epass.splice(i,1);delete RUN.elv[k]}else{if(i<0)RUN.epass.push(k);RUN.elv[k]=v}if(inGame())applyMods()});
  {const w=wrap();btn(w,'ザコ・強敵は箱なし',()=>{RG.noItems=!RG.noItems;if(inGame()&&!BOSS.on){const b=P[1].box;if(RG.noItems){b.on=false;b.cd=99;P[1].items=[]}else b.cd=4}},()=>RG.noItems)}
  {const w=wrap();for(const k of Object.keys(SKILLS))btn(w,SKILLS[k].n,()=>{const i=RUN.skills.indexOf(k);if(i>=0)RUN.skills.splice(i,1);else RUN.skills.push(k)},()=>RUN.skills.includes(k))}
  {const w=wrap();for(const k of Object.keys(SKILLS))btn(w,'発動:'+SKILLS[k].n,()=>{if(state==='play')skillFire(k)})}
  row('ジャンプ台の間隔',()=>RG.jumpT,1,v=>RG.jumpT=clamp(v,1,60));row('スーパーの間隔',()=>RG.chargeT,1,v=>RG.chargeT=clamp(v,2,60));row('バンパー置き直し',()=>RG.blockCD,1,v=>RG.blockCD=clamp(v,1,60));row('バンパー耐久',()=>RG.blockHP,1,v=>RG.blockHP=clamp(v,1,9));row('前兆の時間',()=>RG.tele,.1,v=>RG.tele=clamp(Math.round(v*10)/10,.1,3));
  h('アイテム');{const w=wrap();for(const k of KEYS)btn(w,'自分+'+IT[k].n,()=>{if(P[0].items.length<SLOTS)P[0].items.push(k)})}
  {const w=wrap();for(const k of KEYS)btn(w,'CPU+'+IT[k].n,()=>{if(P[1].items.length<SLOTS)P[1].items.push(k)})}
  {const w=wrap();btn(w,'自分の箱',()=>{if(!P[0].box.on)spawnBox(P[0])});btn(w,'CPU の箱',()=>{if(!P[1].box.on)spawnBox(P[1])});btn(w,'置いた物を消す',()=>{placed.forEach(drop);placed=[]});btn(w,'自分を強化',()=>{P[0].pw=true})}
  h('パリィ・世界');{const w=wrap();btn(w,'一時停止',()=>{SB_FREEZE=!SB_FREEZE},()=>SB_FREEZE);btn(w,'スロー ×0.25',()=>{SB_SLOW=!SB_SLOW},()=>SB_SLOW);btn(w,'パックを中央へ',()=>{serve(0)})}
  row('パックの速さ SPD',()=>SPD,.1,v=>{SPD=clamp(Math.round(v*10)/10,.3,2)});row('パリィ受付 秒',()=>PARC.w,.01,v=>{PARC.w=clamp(Math.round(v*1000)/1000,.01,.4)});row('パリィ停止 秒',()=>PARC.t,.1,v=>{PARC.t=clamp(Math.round(v*10)/10,.1,3)});
  row('パリィ後の敵スタン 秒',()=>RG.parStun,.1,v=>RG.parStun=clamp(Math.round(v*10)/10,0,3));row('ホーミングの曲がり（/秒・Lv1）',()=>RG.homing,.2,v=>RG.homing=clamp(Math.round(v*10)/10,0,10));row('ホーミング Lv2〜 の続く秒',()=>RG.homeT,.5,v=>RG.homeT=clamp(v,.5,10));
  h('ボス（ボス戦中）');{const w=wrap();for(const k of Object.keys(BOSS_NAME))btn(w,BOSS_NAME[k],()=>{if(BOSS.on&&state==='play')bossExec(k)})}
  {const w=wrap();for(const ph of [1,2,3])btn(w,'PHASE '+ph,()=>{if(!BOSS.on)return;BOSS.phase=ph;BOSS.rot[ph]=0;BOSS.next=BOSS_ROT[ph][0]},()=>BOSS.on&&BOSS.phase===ph)}
  row('ボス NULL の P（POWER の表示）',()=>RG.nullP,1,v=>RG.nullP=clamp(v,0,200));
  h('戦力の設定（コスト・予算）');
  for(const k in RG.cost)row('コスト '+({d:'動き d 1.0',hard:'ハード',big:'ビッグ',wide:'ワイド',life:'長持ち',jumper:'JUMPER',blocker:'BLOCKER',charger:'CHARGER',up:'技の強化'})[k],()=>RG.cost[k],1,v=>{RG.cost[k]=clamp(v,0,50)});
  row('予算 ザコ／周',()=>RG.bud.z,1,v=>RG.bud.z=clamp(v,0,30));row('予算 強敵 最初',()=>RG.bud.e0,1,v=>RG.bud.e0=clamp(v,0,60));row('予算 強敵／周',()=>RG.bud.e,1,v=>RG.bud.e=clamp(v,0,30));row('予算の上限（=10000）',()=>RG.bud.max,5,v=>{RG.bud.max=clamp(v,10,200);RG.pow.r=Math.pow(10000/RG.pow.base,1/RG.bud.max)});
  row('レアが出る確率（1枚ごと）',()=>RG.rareP,.05,v=>RG.rareP=clamp(Math.round(v*100)/100,0,1));
  refresh()}

state='rg_title';
if(/[?&]debug/.test(location.search))window.__RGev=src=>eval(src); // テスト用：本体の中の変数を読む
})();
