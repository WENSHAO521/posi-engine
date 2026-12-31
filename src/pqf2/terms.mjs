/**
 * terms.mjs — the wording that identifies each PQF 2.0 criterion, by language.
 *
 * Matching runs on normalizeText() output: lower case, Latin accents removed,
 * punctuation as spaces, Arabic and Persian letter forms unified. A term
 * matches from the start of a word (Latin, Cyrillic) or anywhere (CJK, Arabic
 * script). `*` spans up to 40 characters; a leading `=` asks for whole words.
 * Terms are stems where a language inflects. A leading `#` marks wording that is
 * evidence only as a heading ("About the journal"), not inside a sentence.
 *
 * Every language's terms are tried on every page, because a journal's site is
 * often in another language than its record says. SUPPORTED_LANGUAGES decides
 * only what a miss means: in a language not listed here, nothing found is
 * reported as pending, never as missing evidence.
 */

export const SUPPORTED_LANGUAGES = Object.freeze(['en', 'es', 'pt', 'fr', 'it', 'ca', 'de', 'pl', 'ru', 'uk', 'tr', 'id', 'ms', 'fa', 'ar', 'zh', 'ja', 'ko'])

const T = {
  'PQF2-EG-1': {
    en: '#overview|#journal overview|#mission|#mission statement|aims and scope|aim and scope|aims & scope|aim & scope|aims scope|focus and scope|scope and focus|focus & scope|scope of the journal|journal scope|scope and topics|#about the journal|#about this journal|the journal publishes|the journal aims|journal is devoted to|journal covers|mission of the journal|journal description',
    es: '#alcance|#presentacion|#la revista|#quienes somos|enfoque y alcance|alcance y enfoque|objetivos y alcance|objetivo y alcance|tematica y alcance|enfoque*alcance|#sobre la revista|#acerca de la revista|objetivo de la revista|la revista publica|revista tiene como objetivo|cobertura tematica|presentacion de la revista|alcance tematico',
    pt: '#apresentacao|#a revista|foco e escopo|escopo e foco|objetivo e escopo|objetivos e escopo|escopo da revista|#sobre a revista|#sobre o periodico|missao da revista|a revista publica|a revista tem como objetivo',
    fr: '#presentation|#la revue|la revue accueille|la revue a ete|la revue est|objectifs et portee|but et portee|portee de la revue|presentation de la revue|#a propos de la revue|#a propos de cette revue|#ligne editoriale|la revue publie|la revue a pour|champ de la revue|orientation et portee|champs d interet',
    it: '#presentazione|#la rivista|#chi siamo|focus e ambito|ambito e finalita|finalita e ambito|scopo della rivista|la rivista pubblica|#informazioni sulla rivista|presentazione della rivista|la rivista si propone|#linea editoriale|obiettivi e ambito|#about the journal',
    ca: '#presentacio|#la revista|enfocament i abast|abast i enfocament|objectius i abast|#sobre la revista|#quant a la revista|la revista publica|presentacio de la revista',
    de: '#profil|#konzept|#zeitschrift|fokus und reichweite|ziele und umfang|#uber die zeitschrift|zielsetzung|profil der zeitschrift|die zeitschrift veroffentlicht|zeitschrift fur*versteht sich|ausrichtung der zeitschrift|selbstverstandnis|#uber das journal|themenschwerpunkt',
    pl: 'cel i zakres|cele i zakres|zakres tematyczny|#o czasopismie|profil czasopisma|tematyka czasopisma|czasopismo publikuje|misja czasopisma|#o pismie|na łamach|na lamach',
    ru: 'цели и задачи|цель и задачи|#о журнале|тематика журнала|цели журнала|журнал публикует|тематические разделы|миссия журнала|в журнале публикуются|направления журнала',
    uk: 'мета і завдання|мета та завдання|цілі та завдання|#про журнал|галузь та проблематика|тематика журналу|журнал публікує|мета журналу|проблематика|цілі та сфера|#про видання',
    tr: 'amac ve kapsam|amac kapsam|#dergi hakkinda|derginin amaci|amaci ve kapsami|#dergimiz',
    id: 'fokus dan ruang lingkup|focus and scope|ruang lingkup|#tentang jurnal|jurnal ini menerbitkan|cakupan jurnal|fokus & ruang',
    ms: 'fokus dan skop|skop jurnal|#tentang jurnal',
    fa: 'اهداف و چشم انداز|اهداف و محورها|محورهای نشریه|#درباره نشریه|#درباره مجله|اهداف نشریه|اهداف مجله|معرفی نشریه|معرفی مجله|حوزه های موضوعی|اهداف و زمینه',
    ar: 'اهداف المجله|اهداف ونطاق|نطاق المجله|#عن المجله|#حول المجله|رساله المجله|مجالات النشر|التركيز والنطاق|رويه المجله|نبذه عن المجله',
    zh: '期刊简介|期刊簡介|本刊简介|本刊簡介|#关于本刊|#關於本刊|办刊宗旨|辦刊宗旨|期刊介绍|期刊介紹|征稿范围|徵稿範圍|收稿范围|刊登范围|本刊主要刊登|本刊宗旨|宗旨|杂志简介|目标与范围|目標與範圍|发文范围|期刊信息',
    ja: '#概要|目的と範囲|本誌の目的|#本誌について|刊行目的|#ジャーナルについて|誌の概要|掲載対象|対象分野|投稿対象',
    ko: '목적과 범위|목적 및 범위|저널 소개|학술지 소개|학회지 소개|발간 목적|간행 목적|투고 범위',
  },
  'PQF2-EG-2': {
    en: 'editorial board|editorial team|board of editors|editorial staff|editor in chief|editors in chief|chief editor|editorial committee|editorial masthead|advisory board|editorial advisory|managing editor|scientific committee|associate editor',
    es: 'comite editorial|consejo editorial|equipo editorial|consejo de redaccion|comite cientifico|consejo asesor|editor jefe|editora jefe|editor en jefe|editora en jefe|director de la revista|cuerpo editorial|consejo cientifico|director editor|comite de redaccion',
    pt: 'conselho editorial|corpo editorial|equipe editorial|comite editorial|comissao editorial|editor chefe|editora chefe|editores chefes|conselho cientifico|expediente|equipa editorial|editor responsavel',
    fr: 'comite de redaction|comite editorial|equipe editoriale|redacteur en chef|redactrice en chef|comite scientifique|conseil scientifique|directeur de la publication|directrice de la publication|comite de lecture',
    it: 'comitato editoriale|comitato scientifico|comitato di redazione|direttore responsabile|gruppo editoriale|direttore scientifico|consiglio direttivo|redazione|direzione',
    ca: 'consell editorial|equip editorial|consell de redaccio|comite cientific|consell assessor|comite editorial',
    de: 'redaktionsbeirat|herausgeber|wissenschaftlicher beirat|redaktionsteam|chefredakt|schriftleitung|redaktion|editorial board',
    pl: 'rada naukowa|kolegium redakcyjne|zespol redakcyjny|redaktor naczelny|komitet redakcyjny|redaktor naczelna|rada redakcyjna|zespół redakcyjny|zespoł redakcyjny|sklad redakcji',
    ru: 'редакционная коллегия|редколлеги|редакционный совет|главный редактор|редакционной коллегии|состав редакции|редакционная команда|редакционного совета',
    uk: 'редакційна колегія|редколегі|редакційна рада|головний редактор|редакційний штат|редакційної колегії|склад редакц|редакційна команда',
    tr: 'editor kurulu|yayin kurulu|danisma kurulu|bas editor|dergi kurullari|editorler kurulu|dergi kurulu|kurullar|hakem kurulu|bilim kurulu',
    id: 'dewan redaksi|dewan editor|tim editor|tim redaksi|pemimpin redaksi|ketua editor|dewan penyunting|susunan redaksi|ketua penyunting|editorial team',
    ms: 'lembaga editor|sidang editor|ketua editor',
    fa: 'هیات تحریریه|هیئت تحریریه|سردبیر|اعضای هیات|مدیر مسیول|مدیر مسئول|هیات تحریریه',
    ar: 'هييه التحرير|هيئه التحرير|رييس التحرير|رئيس التحرير|اللجنه العلميه|هييه تحرير|الهييه الاستشاريه|الهيئه الاستشاريه|فريق التحرير',
    zh: '编委会|編委會|编辑委员会|編輯委員會|主编|主編|编委|編輯部|编辑团队|編輯團隊|编辑部|编辑成员',
    ja: '編集委員|編集長|編集委員会|編集幹事|エディトリアルボード|編集体制',
    ko: '편집위원|편집위원회|편집장|편집인|편집진',
  },
  'PQF2-EI-1': {
    en: 'editorial independence|independence of the editor|editorially independent|editorial freedom|editorial autonomy|submissions by editors|submissions from editors|submitted by editors|editors* own submissions|editors* own manuscripts|authored by editors|editors as authors|guard*influence*editorial decisions|not influence editorial|do not influence*editorial decision|not affect*editorial decision|solely*intellectual content|intellectual content without regard',
    es: 'independencia editorial|autonomia editorial|manuscritos*de los editores|articulos*de los editores|sin influencia*editorial',
    pt: 'independencia editorial|autonomia editorial|submissoes de editores|autonomia dos editores',
    fr: 'independance editoriale|autonomie editoriale|liberte editoriale|independance de la redaction',
    it: 'indipendenza editoriale|autonomia editoriale',
    ca: 'independencia editorial|autonomia editorial',
    de: 'redaktionelle unabhangigkeit|unabhangigkeit der redaktion|redaktionell unabhangig|unabhangigkeit der herausgeb',
    pl: 'niezaleznosc redakc|niezaleznosci redakc|niezależność redak',
    ru: 'редакционная независимост|независимость редак|редакционной независимост|независимость редакционной',
    uk: 'редакційна незалежніст|незалежність редак|редакційної незалежн',
    tr: 'editoryal bagimsizlik|editoryal bagımsızlık|editorlerin bagimsizli|yayin bagimsizligi|editoryal ozgurluk',
    id: 'independensi editor|kebebasan editor|independensi redaksi|kemandirian editor',
    ms: 'kebebasan editorial',
    fa: 'استقلال سردبیر|استقلال هیات|استقلال تحریریه',
    ar: 'استقلاليه التحرير|الاستقلال التحريري|استقلال هي',
    zh: '编辑独立|編輯獨立|编委投稿|编辑投稿|編輯自主|编辑自主',
    ja: '編集の独立|編集の自由|編集上の独立',
    ko: '편집 독립|편집권|편집의 독립|편집의 자유',
  },
  'PQF2-PR-1': {
    en: 'peer review|peer reviewed|double blind|single blind|double anonym|review process|reviewing process|refereed|external reviewers|editorial review|evaluation process|open review|independent reviewers',
    es: 'revision por pares|evaluacion por pares|arbitraje|doble ciego|proceso de evaluacion|proceso de revision|pares evaluadores|#revisores externos|pares ciegos|evaluacion externa|evaluadores externos|proceso de arbitraje|dictaminacion|dictamen',
    pt: 'avaliacao por pares|revisao por pares|duplo cego|dupla cega|avaliacao cega|processo de avaliacao|avaliadores ad hoc|#pareceristas|#avaliacao pelos pares|arbitragem cientifica|as cegas|revisao pelos pares',
    fr: 'evaluation par les pairs|double aveugle|comite de lecture|processus d evaluation|deux evaluateurs|par des evaluateurs|double anonymat|relecture par les pairs|revision par les pairs|procedure d evaluation|evaluation des articles|revue par les pairs|double insu',
    it: 'revisione paritaria|doppio cieco|referaggio|peer review|processo di revisione|revisione tra pari|revisori anonimi|valutazione tra pari|double blind',
    ca: 'revisio per experts|revisio d experts|avaluacio per parells|doble cec|proces d avaluacio|avaluacio d experts|revisio per parells|avaluadors externs|avaluacio externa',
    de: 'review verfahren|reviewverfahren|begutacht|begutachtung|#gutachter|peer review|doppelblind|doppelt blind|begutachtungsverfahren',
    pl: 'proces recenz|procedura recenz|recenzj|#recenzent|recenzowan|zasady recenz',
    ru: 'рецензирован|#рецензент|двойное слепое|экспертная оценка|порядок рецензир',
    uk: 'рецензуванн|#рецензент|процес рецензу|подвійне сліпе|експертне оцінюв',
    tr: 'hakem sureci|cift kor|hakem degerlendirme|degerlendirme sureci|kor hakem|cift tarafli kor|hakemli|hakemlik|#hakem',
    id: 'proses peer review|penelaahan|#mitra bestari|#proses review|proses telaah|double blind|peer review|#penelaah|proses reviu|proses penilaian artikel',
    ms: 'penilaian rakan|proses penilaian|pewasitan',
    fa: 'داوری|فرایند داوری|فرآیند داوری|فرایند پذیرش|#داوران|همتاخوانی|دو سو ناشناس|دوسوکور',
    ar: 'تحكيم|#المحكمين|مراجعه الاقران|محكمه|التقييم المزدوج|مراجعه النظراء',
    zh: '同行评审|同行評審|同行评议|同行評議|同行审阅|双盲|雙盲|匿名评审|匿名評審|匿名審查|匿名审稿|专家评审|審查流程|审稿流程|審稿流程|审稿制度|盲审|外审|外審|三审',
    ja: '査読|ピアレビュー|審査方法|審査過程',
    ko: '동료 심사|동료심사|심사 절차|논문 심사|심사규정|심사 규정|#심사위원|심사과정|피어 리뷰|논문심사',
  },
  'PQF2-PR-2': {
    en: 'reviewer guideline|guidelines for reviewer|guide for reviewer|guidelines for referee|reviewer instruction|instructions for reviewer|instructions to reviewer|information for reviewer|for reviewers|duties of reviewer|responsibilities of reviewer|reviewer responsibilit|reviewers responsibilit|reviewers should|reviewers must|responsibilities of the reviewer|duties of the reviewer|reviewer form|duties of peer reviewer',
    es: 'guia para revisores|guia para evaluadores|guia para los revisores|guia para los evaluadores|instrucciones para revisores|instrucciones para evaluadores|responsabilidades de los revisores|obligaciones de los revisores|deberes de los revisores|para revisores|para evaluadores|compromisos de los revisores|deberes de los evaluadores|responsabilidades de los evaluadores|directrices para revisores|directrices para evaluadores|guia de evaluacion|guia para arbitros|obligaciones de los evaluadores|directrices*evaluadores|normas para*evaluadores|responsabilidad*revisores',
    pt: 'diretrizes para avaliadores|diretrizes para revisores|orientacoes para avaliadores|orientacoes aos avaliadores|orientacoes para pareceristas|para avaliadores|para pareceristas|deveres dos revisores|deveres dos avaliadores|responsabilidades dos revisores|responsabilidades dos avaliadores|instrucoes para avaliadores|diretrizes aos avaliadores|deveres dos pareceristas|orientacoes para revisores',
    fr: 'guide pour les evaluateurs|instructions aux evaluateurs|devoirs des evaluateurs|responsabilites des evaluateurs|responsabilites des relecteurs|devoirs des relecteurs|consignes aux evaluateurs|obligations des evaluateurs|pour les evaluateurs|engagements des evaluateurs|obligations des relecteurs',
    it: 'linee guida per i revisori|doveri dei revisori|doveri dei referee|doveri dei referees|responsabilita dei revisori|per i revisori|obblighi dei revisori|istruzioni per i revisori|doveri dei reviewer|doveri dei peer',
    ca: 'guia per a revisors|per a revisors|instruccions per als revisors|responsabilitats dels revisors|deures dels revisors|guia per als avaluadors|obligacions dels revisors',
    de: 'hinweise fur gutachter|richtlinien fur gutachter|leitfaden fur gutachter|informationen fur gutachter|pflichten der gutachter|aufgaben der gutachter|fur gutachter|verantwortung der gutachter',
    pl: 'wytyczne dla recenzent|informacje dla recenzent|dla recenzent|instrukcja dla recenzent|obowiazki recenzent|formularz recenz',
    ru: 'рецензентам|для рецензентов|обязанности рецензент|памятка рецензент|руководство*рецензент|этика рецензент|ответственность рецензент|рекомендации*рецензент',
    uk: 'рецензентам|для рецензентів|обов язки рецензент|пам ятка*рецензент|етика рецензент|відповідальність рецензент|відповідальність*рецензент',
    tr: 'hakem rehberi|hakemler icin|hakem kilavuzu|hakemlerin sorumlulu|hakemlerin etik|hakem yonergesi|hakemlerin gorev|hakemlerin sorumluluk',
    id: 'panduan reviewer|pedoman reviewer|panduan mitra bestari|panduan penelaah|tugas reviewer|tanggung jawab reviewer|kewajiban reviewer|tugas mitra bestari|pedoman untuk reviewer|petunjuk reviewer|panduan bagi reviewer|reviewer guideline|duties of reviewer|tanggung jawab*bestari|tugas penelaah|kewajiban mitra',
    ms: 'garis panduan penilai|panduan pewasit',
    fa: 'راهنمای داوران|برای داوران|وظایف داوران|دستورالعمل داوری|مسئولیت داوران|مسیولیت داوران|تعهدات داوران|مسیولیت های داوران|منشور اخلاقی داوران',
    ar: 'دليل المحكم|ارشادات للمحكمين|ارشادات المحكمين|تعليمات المحكمين|واجبات المحكم|مسيوليات المحكم|مسؤوليات المحكم|للمحكمين|دليل المراجع|مسؤوليات المراجع|واجبات المراجع',
    zh: '审稿指南|審稿指南|审稿人指南|审稿须知|審稿須知|评审指南|審查須知|评审专家须知|审稿人责任|审稿专家|审稿人的责任|评审人责任|審稿人責任|审稿人须|审稿人应|審查人員|审阅人',
    ja: '査読者の責任|査読ガイドライン|査読者へ|査読要領|査読者ガイド|査読規程|査読者向け|査読者は',
    ko: '심사자 가이드|심사위원 가이드|심사자의|심사위원 윤리|심사위원의|심사자 윤리|심사자를 위한|심사위원이 지켜야',
  },
  'PQF2-PE-1': {
    en: 'ethic code|publication ethics|publishing ethics|ethics statement|ethics policy|ethical policy|ethical guideline|ethics guideline|malpractice|code of conduct|research misconduct|scientific misconduct|academic misconduct|#ethical standards|publication ethic|code of ethics|#ethical principles|ethical code|ethics and malpractice|committee on publication ethics',
    es: 'etica de publicacion|etica de la publicacion|etica en la publicacion|etica editorial|codigo de etica|codigo etico|#buenas practicas|malas practicas|declaracion etica|declaracion de etica|#principios eticos|#normas eticas|etica de las publicaciones|politica etica|politicas eticas|#aspectos eticos|etica en publicacion|etica y buenas',
    pt: 'praticas eticas|etica de publicacao|etica na publicacao|etica em publicacao|etica da publicacao|codigo de etica|#boas praticas|ma conduta|politica de etica|#principios eticos|etica editorial|etica e integridade|diretrizes eticas|declaracao de etica|codigo de conduta|politica etica|codigo de boas|etica e boas',
    fr: 'code d ethique|ethique de publication|ethique de la publication|ethique editoriale|charte ethique|code de conduite|#bonnes pratiques|politique ethique|deontologie|ethique des publications|#ethique et|inconduite|mauvaises pratiques|declaration ethique|engagement ethique',
    it: 'etica della pubblicazione|etica di pubblicazione|codice etico|etica editoriale|etica delle pubblicazioni|norme etiche|codice di condotta|etica pubblic|politica etica|#principi etici|dichiarazione etica|etica nella pubblicazione',
    ca: 'etica de publicacio|codi etic|#bones practiques|etica en la publicacio|etica editorial|declaracio etica|codi de conducta|etica de la publicacio',
    de: 'publikationsethik|ethikrichtlinie|gute wissenschaftliche praxis|guter wissenschaftlicher praxis|ethische richtlinien|verhaltenskodex|ethische grundsatze|publikationsethische|ethische standards|wissenschaftliches fehlverhalten',
    pl: 'etyka publik|etyka wydaw|zasady etyc|kodeks etyc|etyki publik|etyki wydaw|zasady etyki|standardy etyc|ghostwriting|#etyczne|naduzyci',
    ru: 'публикационная этика|этика публикац|издательская этика|публикационной этик|редакционная этика|этические нормы|этические принципы|этика научных публик|издательской этик|этические стандарты|этический кодекс|редакционной этик|кодекс этики',
    uk: 'публікаційна етика|етика публікац|публікаційної етик|видавнича етика|етичні норми|етичні принципи|етичний кодекс|етика та|етичні стандарт|редакційна етика|етичні зобов',
    tr: 'yayin etigi|#etik ilke|yayin etik|#etik kural|etik beyan|etik politika|#etik ilkeler|yayin etiği|etik sorumluluk',
    id: 'etika publikasi|kode etik|etika penerbitan|pernyataan etika|publication ethic|malpraktik|etika publikasi',
    ms: 'etika penerbitan|etika penerbit',
    fa: 'اخلاق نشر|اصول اخلاق|منشور اخلاق|اخلاق انتشار|اخلاق در نشر|اخلاق پژوهش|اخلاق علمی|اصول اخلاقی|سوء رفتار|منشور و موازین|موازین اخلاق|بیانیه اخلاق|کمیته اخلاق نشر',
    ar: 'اخلاقيات النشر|اخلاقيات البحث|ميثاق اخلاق|سوء السلوك|اخلاقيات المجله|اخلاقيات والبحث|بيان الاخلاق|الاخلاقيات|سوء الممارس|اخلاقيات',
    zh: '出版伦理|出版倫理|学术道德|學術道德|学术不端|學術不端|科研诚信|科研誠信|伦理声明|倫理聲明|学术诚信|學術誠信|学术规范|道德规范|学术伦理|學術倫理|出版道德|伦理规范',
    ja: '出版倫理|研究倫理|投稿倫理|倫理規定|倫理規程|研究不正|不正行為|倫理指針|倫理綱領|倫理方針',
    ko: '출판 윤리|출판윤리|연구 윤리|연구윤리|윤리 규정|윤리규정|윤리강령|부정행위',
  },
  'PQF2-RI-1': {
    en: 'plagiari|similarity check|similarity index|turnitin|ithenticate|crosscheck|crossref similarity|similarity report|copyleaks|text recycling',
    es: 'plagio|antiplagio|deteccion de plagio|anti plagio|similitud',
    pt: 'plagio|antiplagio|similaridade|detecc*plagio',
    fr: 'plagiat|anti plagiat|logiciel*similitude|detection du plagiat',
    it: 'plagio|antiplagio', ca: 'plagi', de: 'plagiat', pl: 'plagiat|antyplagiat',
    ru: 'плагиат|антиплагиат|заимствован', uk: 'плагіат|антиплагіат|запозичен',
    tr: 'intihal|benzerlik', id: 'plagiat|plagiaris|plagiasi|similarity', ms: 'plagiat',
    fa: 'سرقت ادبی|سرقت علمی|مشابهت یاب|همانندجو|سرقت', ar: 'السرقه العلميه|سرقه علميه|الانتحال|الاستلال|انتحال|السرقات العلميه|سرقه ادبيه|السرقه الادبيه|نسبه التشابه',
    zh: '查重|抄袭|抄襲|剽窃|剽竊|相似度|重复率|重複率|相似性检测|重合率', ja: '剽窃|盗用|類似度|ithenticate', ko: '표절|유사도|유사율',
  },
  'PQF2-RI-2': {
    en: 'informed consent|animal welfare|institutional review board|ethics committee approval|ethics approval|ethical approval|human subjects|human participants|declaration of helsinki|animal ethics|animal research|human and animal|human or animal|ethics committee',
    es: 'consentimiento informado|declaracion de helsinki|comite de etica de*investigaci|comite de etica en*investigaci|aproba*comite de etica|comite de etica em pesquisa|seres humanos|experimentacion animal|comite de bioetica', pt: 'consentimento livre|consentimento informado|declaracao de helsinque|declaracao de helsinquia|comite de etica de*investigaci|comite de etica en*investigaci|aproba*comite de etica|comite de etica em pesquisa|seres humanos|comissao de etica|etica em pesquisa',
    fr: 'consentement eclaire|declaration d helsinki|comite d ethique de la recherche|avis*comite d ethique|sujets humains|experimentation animale', it: 'consenso informato|dichiarazione di helsinki|comitato etico', ca: 'consentiment informat|declaracio de helsinki|comite d etica de la recerca',
    de: 'einverstandniserklarung|deklaration von helsinki|ethikkommission|tierversuch|informierte einwilligung', pl: 'swiadoma zgod|deklaracj*helsinsk|komisji bioetyczn|zgoda komisji|bioetyczn|komisj* etyczn',
    ru: 'информированное согласие|информированного согласия|хельсинкск|этического комитета|этическим комитетом|этический комитет', uk: 'інформован* згод|гельсінськ|етичного комітету|комісі* з біоетики|біоетик',
    tr: 'etik kurul|helsinki bildir|bilgilendirilmis onam|onam form', id: 'informed consent|persetujuan etik|komite etik|deklarasi helsinki|ethical clearance|izin etik|subjek manusia', ms: 'jawatankuasa etika',
    fa: 'رضایت آگاهانه|کمیته اخلاق پژوهش|کمیته اخلاق در پژوهش|کمیته اخلاق پزشک|هلسینکی|کد اخلاق|حیوانات', ar: 'الموافقه المستنيره|هلسنكي|لجنه الاخلاقيات البحث|الموافقه الاخلاقيه|لجنه اخلاقيات البحث', zh: '知情同意|伦理委员会|倫理委員會|动物福利|赫尔辛基|赫爾辛基|伦理审查|倫理審查|动物实验|伦理批准', ja: 'ヘルシンキ|倫理委員会|インフォームド コンセント|インフォームドコンセント|動物実験', ko: '헬싱키|생명윤리|기관윤리|기관생명윤리|동물실험|사전 동의|피험자',
  },
  'PQF2-AT-1': {
    en: 'authorship|author contribution|contributorship|#icmje|credit taxonomy|contributions of authors|contributor roles|qualify as author|credited as author|listed as author',
    es: 'autoria|contribucion de los autores|contribucion de autor|taxonomia credit|criterios de autoria|contribucion de autoria|contribuciones de los autores', pt: 'autoria|contribuicao dos autores|contribuicoes dos autores|contribuicao de autoria|taxonomia credit',
    fr: 'qualite d auteur|contribution des auteurs|#paternite|contributions des auteurs|liste des auteurs|statut d auteur|taxonomie credit', it: 'paternita|autorialita|contributo degli autori|contributi degli autori|paternita dell opera|paternita del', ca: 'autoria|contribucio dels autors',
    de: 'autorenschaft|autorschaft|beitrage der autor|autor innenschaft', pl: 'autorstw|wklad autor|wkład autor|udzial autor|wkładu autor', ru: 'авторство|авторства|вклад авторов|вклад автор|критерии авторства|авторстве', uk: 'авторство|авторства|внесок автор|авторстві|внеску автор',
    tr: 'yazarlik|yazar katki|yazarlarin katki|yazar katkı', id: 'kepenulisan|kontribusi penulis|kepengarangan|authorship|kontribusi*penulis', ms: 'sumbangan pengarang|kepengarangan', fa: 'مشارکت نویسندگان|نویسندگی|سهم نویسندگان|نقش نویسندگان|پدیدآور|معیارهای نویسند', ar: 'مساهمات المولف|التاليف|مساهمه المولف|حقوق التاليف والمساهم|اسهامات المولف|مساهمات الباحث', 
    zh: '作者贡献|作者貢獻|署名规范|署名規範|作者资格|作者資格|作者身份|作者署名|署名要求|署名应|署名權|署名原则|不当署名', ja: 'オーサーシップ|著者資格|著者の貢献|著者の役割|著者としての', ko: '저자 자격|저자자격|저자의 기여|저자 기여|저자됨|저자권|부당한 저자|저자의 역할|저자의 요건',
  },
  'PQF2-AT-2': {
    en: 'author guideline|guidelines for author|guide for author|instructions for author|instructions to author|information for author|submission guideline|manuscript preparation|submission preparation|preparation of manuscript|for authors|author instruction|submission requirements|submission of manuscript|manuscript submission|call for papers|notes for contributors|style guide',
    es: 'directrices para autor|directrices para los autor|normas para autor|normas para los autor|instrucciones para autor|instrucciones para los autor|instrucciones a los autor|normas de publicacion|guia para autor|guia para los autor|normas editoriales|envio de articulos|lista de comprobacion|para autores|normas de presentacion|pautas para autor|directrices de autor|envios|normas para la presentacion|instructivo para autor',
    pt: 'diretrizes para autor|diretrizes aos autor|normas para publicacao|instrucoes aos autor|instrucoes para autor|normas de publicacao|normas para submissao|condicoes para submissao|para autores|normas para autor|diretrizes para os autor|submissoes|instrucoes para os autor|normas para apresentacao|normas de submissao|orientacoes aos autor',
    fr: 'directives aux auteur|instructions aux auteur|consignes aux auteur|recommandations aux auteur|normes de publication|soumission|soumettre un article|guide de l auteur|guide aux auteur|directives aux autrice|instructions pour les auteur|aux auteurs|pour les auteur|proposer un article|normes editoriales|feuille de style|consignes*auteur',
    it: 'linee guida per gli autori|linee guida per gli autor|istruzioni per gli autor|norme per gli autor|norme redazionali|norme editoriali|proposte|per gli autori|istruzioni agli autori|norme per la pubblicazione|inviare un*contributo',
    ca: 'normes per als autor|directrius per a autor|directrius per als autor|instruccions per als autor|normes de publicacio|per a autors|normes de presentacio|trameses|instruccions per a*autor',
    de: 'richtlinien fur autor|hinweise fur autor|autorenhinweise|autorenrichtlinien|manuskriptgestaltung|einreichung|fur autor|manuskripte|hinweise zur manuskript|richtlinien zur einreichung|autor innenrichtlinien|informationen fur autor|beitragseinreichung',
    pl: 'dla autorow|wytyczne dla autor|zasady publikowania|instrukcja dla autor|wymogi redakcyjne|informacje dla autor|wskazowki dla autor|przygotowanie tekst|przygotowania tekst|zasady przygotowania|wymagania redakcyjne|wymogi edytorskie|instrukcje dla autor',
    ru: 'авторам|для авторов|правила для авторов|требования к*рукопис|требования к*стат|руководство для авторов|требования к оформлению|правила оформления|порядок представления|подготовк*рукопис|правила направления', uk: 'авторам|для авторів|вимоги до*стат|вимоги до*рукопис|керівництво для авторів|правила оформлення|вимоги до оформлення|умови публікації|вимоги до матеріалів|подання',
    tr: 'yazim kural|yazar rehberi|yazarlar icin|yazarlara bilgi|yazar kilavuzu|makale gonder|yayin kurallari|yazarlara|yazim ilke', id: 'pedoman penulis|panduan penulis|petunjuk penulis|petunjuk bagi penulis|pedoman bagi penulis|author guideline|panduan bagi penulis|template artikel|syarat penyerahan|penyerahan naskah', ms: 'panduan pengarang|panduan penulis|garis panduan penulis',
    fa: 'راهنمای نویسندگان|راهنمای نگارش|شرایط پذیرش|راهنمای تدوین|شیوه نامه|ارسال مقاله|نحوه نگارش|شیوه نگارش|راهنمای تهیه', ar: 'تعليمات للمولفين|ارشادات المولف|دليل المولف|قواعد النشر|شروط النشر|تعليمات النشر|ارشادات للمولف|تعليمات المولف|دليل الباحث|تعليمات للباحث|ضوابط النشر|ارشادات النشر',
    zh: '投稿指南|投稿须知|投稿須知|作者指南|稿约|稿約|征稿启事|徵稿啟事|投稿要求|来稿要求|撰稿须知|撰稿須知|徵稿簡則|撰稿體例|作者须知|作者須知|征稿简则|投稿说明|投稿規則|投稿准则', ja: '投稿規程|投稿規定|執筆要領|投稿案内|投稿要領|投稿ガイド|投稿の手引|原稿作成|執筆要項|投稿について', ko: '투고 규정|투고규정|투고 안내|투고안내|저자 가이드|원고 작성|논문 투고|투고 지침|작성 요령|투고요령|집필 요령|투고방법',
  },
  'PQF2-FT-1': {
    en: '#author fee|charge authors|charges authors|charge the authors|charged to authors|article processing charge|article processing fee|=apc|=apcs|publication fee|publication charge|processing charge|processing fee|submission fee|submission charge|page charge|author fee|no fee|no charge|does not charge|do not charge|not charge|free of charge*author|author charges|publishing fee|charges to author|without any fee|no publication cost|no cost*author|open access fee|article publishing charge|publishing charge|publication cost|free for authors|not require*fees|no apc',
    es: 'cargos para los autor|cargos para autor|cargos a los autor|cargos por procesamiento|costos de publicacion|costes de publicacion|coste de publicacion|costo de publicacion|no cobra|sin costo|sin coste|gratuit*autor|tarifas|cargo por publicacion|cargos por publicacion|gastos de publicacion|gastos de procesamiento|cobro|cuotas|no tiene costo|cargo alguno|tasas de publicacion|costo alguno|coste alguno|no hay cargos|no se cobr|tasas|costes de procesamiento|costos de procesamiento|cargos por*articulos',
    pt: 'taxa de publicacao|taxas de publicacao|taxa de submissao|taxas de submissao|custos de publicacao|nao cobra|taxa de processamento|taxas de processamento|gratuit*autor|encargos|isento de taxas|nao ha cobranca|sem custos|taxas|nao sao cobrad|nao ha taxa|cobranca de taxa|cobranca',
    fr: 'frais de publication|frais de traitement|frais de soumission|sans frais|aucun frais|gratuit*auteur|frais*auteur|frais d edition|charges de publication|ne demande aucun|aucune participation financiere|contribution financiere',
    it: 'spese di pubblicazione|costi di pubblicazione|oneri di pubblicazione|nessun costo|costi per gli autori|nessun contributo|tariffe|non sono richiesti|nessuna spesa|nessuna tassa|gratuit*autor|tasse di pubblicazione|non richiede*pagamento|contributo economico',
    ca: 'costos de publicacio|cost de publicacio|carrecs per|sense cost|no cobra|gratuit*autor|despeses de publicacio|taxes', de: 'publikationsgebuhr|bearbeitungsgebuhr|autorengebuhr|keine gebuhren|kostenfrei|publikationskosten|keine kosten|gebuhren|kostenlos*autor|veroffentlichungsgebuhr',
    pl: 'oplat|opłat|bezplatn*autor|nie pobiera|koszty publikacji', ru: 'плата за публикац|стоимость публикац|бесплатн*публик|публикац*бесплатн|плата за|оплата публикац|не взима|плата с автор|платы за|редакционный сбор|условия оплаты|взимается', uk: '#платежі|фінансові умови|оплата|вартість публікац|плата за|безкоштовн*публікац|безкоштовн*автор|публікац*безкоштовн|для авторів*безкоштовн|не стягу|безоплатн*публікац|публікац*безоплатн|безоплатн*автор|плати за|оплати|вартість',
    tr: 'makale islem ucret|yayin ucret|ucret alinma|ucret talep|ucret politika|basvuru ucret|=ucret|ucretler|ucret ode', id: 'biaya publikasi|biaya pemrosesan|biaya penerbitan|tidak dipungut biaya|biaya pengiriman|biaya artikel|biaya penulis|tidak memungut|article processing charge|biaya proses|biaya pemuatan|bebas biaya|tidak dikenakan biaya', ms: 'yuran penerbitan|caj penerbitan|caj pemprosesan|yuran',
    fa: 'هزینه انتشار|هزینه چاپ|هزینه داوری|هزینه پردازش|هزینه بررسی|هزینه های|هزینه', ar: 'رسوم النشر|رسوم|اجور النشر|تكاليف النشر', zh: '版面费|版面費|审稿费|審稿費|发表费|發表費|稿件处理费|文章处理费|文章處理費|不收取|免收|收费标准|收費標準|出版费|出版費|处理费|免费发表|刊登費|費用|收费|稿件處理費', ja: '掲載料|投稿料|論文掲載料|掲載費|無料*投稿|投稿*無料|出版費用|超過料金', ko: '게재료|심사료|투고료|논문 처리 비용|게재비|심사비|출판 비용',
  },
  'PQF2-FT-2': {
    en: 'waiver|waive|fee discount|discount*fee|discount*charge|reduced fee|fee reduction', es: 'exencion*pago|exencion*tarifa|exencion*costo|exencion*cargo|exoneracion|descuento', pt: 'isencao|isencoes|desconto', fr: 'exoneration|exemption*frais|reduction*frais|dispense de frais', it: 'esenzione|esenzioni|riduzione*cost|sconti', ca: 'exempcio|descompte', de: 'gebuhrenerlass|ermassigung|gebuhrenbefreiung|erlass der', pl: 'zwolnieni*oplat|zwolnieni*opłat|znizk|zwolnic', ru: 'освобожд*оплат|освобожд*платы|скидк|льгот', uk: 'звільнен*оплат|знижк|звільнен*плати|пільг', tr: 'ucret muafiyet|muafiyet|indirim', id: 'keringanan|pembebasan biaya|waiver|diskon|potongan biaya', ms: 'pengecualian yuran', fa: 'تخفیف|معافیت', ar: 'اعفاء|خصم|تخفيض', zh: '减免|減免|费用减免|费用豁免|費用豁免|优惠|折扣', ja: '減免|免除|割引', ko: '면제|감면|할인',
  },
  'PQF2-FT-3': {
    en: 'advertising|advertisement|sponsorship|revenue source|sources of revenue|source of income|financial support for the journal|funding of the journal|journal is funded|journal is financed|business model|#sources of support|supported financially|direct marketing',
    es: 'publicidad|patrocinador|financiacion de la revista|financiamiento de la revista|fuentes de financiamiento|fuentes de ingreso|fuentes de financiacion|modelo de negocio|financiada por|anuncios publicitarios', pt: 'publicidade|patrocinador|financiamento da revista|fontes de apoio|fontes de receita|fontes de financiamento|modelo de negocio|agencias de fomento|anuncios', fr: 'publicite|parrainage|financement de la revue|sources de revenus|sources de financement|soutien financier|modele economique|avec le soutien', it: 'pubblicita|sponsorizzazion|finanziamento della rivista|fonti di finanziamento|modello di business|fonti di supporto|sostegno finanziario', ca: 'publicitat|patrocini|financament de la revista|fonts de financament|fonts de suport|model de negoci', de: 'werbung|anzeigen|sponsoring|finanzierung der|finanziert durch|gefordert durch|geschaftsmodell',
    pl: 'reklam|sponsorow|zrodla finansowania|źródła finansowania|źrodła finansowania', ru: 'реклам|спонсорств|источники финансир|финансирование журнала|источники дохода', uk: 'реклам|спонсорств|джерела фінансув|фінансування журналу', tr: 'reklam|sponsorluk|gelir kaynak|mali kaynak|finansman', id: 'iklan|sponsorship|sumber pendanaan|sumber pendapatan|advertis|pendanaan jurnal|sumber dana', ms: 'pengiklanan|penajaan', fa: 'تبلیغات|حامیان مالی|حامی مالی|منابع مالی|منبع درآمد|آگهی', ar: 'الاعلانات|الرعايه|مصادر التمويل|مصادر الدخل|سياسه الاعلان|مصادر الدعم', zh: '广告|廣告|赞助|贊助|经费来源|經費來源|资助单位|收入来源|营收', ja: '広告|協賛|スポンサー|収入源|資金源', ko: '광고|후원|재정 지원|재원|수입원',
  },
  'PQF2-CL-1': {
    en: 'keep the copyright|keep copyright|retain*copyright|hold the copyright|holds the copyright|copyright remains|copyright belongs|creative commons|cc by|copyright notice|copyright policy|copyright and licen|licensing terms|license terms|copyright transfer|copyright agreement|authors retain|retain copyright|copyright holder|copyright statement|publishing agreement|license agreement|copyright of the article|copyright for the article|copyright of article|copyright is|open license|copyright belongs|terms of use*article|licensed under|reuse of|copyright licen|publishing rights',
    es: 'derechos de autor|aviso de derechos|licencia creative|politica de copyright|cesion de derechos|derechos de copia|licencia de uso|licencia cc|derechos patrimoniales|#propiedad intelectual|nota de copyright', pt: 'direitos autorais|direito autoral|declaracao de direito|licenca creative|licenca cc|politica de direitos|cessao de direitos|direitos de autor|#propriedade intelectual', fr: 'droits d auteur|droit d auteur|licence creative|cession de droits|avis de droit|licence cc|#propriete intellectuelle|contrat de cession', it: 'diritto d autore|diritti d autore|licenza creative|licenza cc|informativa sul copyright', ca: 'drets d autor|llicencia creative|llicencia cc|avis de copyright|avis de drets|drets d explotacio|#propietat intel', de: 'urheberrecht|creative commons lizenz|lizenz|nutzungsrecht|verwertungsrecht', pl: 'prawa autorskie|praw autorskich|licencj|prawo autorskie', ru: 'авторские права|авторских прав|авторское право|лицензи*creative|лицензионн|авторским прав|лицензия|лицензии', uk: 'авторські права|авторських прав|авторське право|ліцензі|авторським прав',
    tr: 'telif hak|telif devir|creative commons|lisans', id: 'hak cipta|lisensi|copyright notice', ms: 'hak cipta', fa: 'حق چاپ|حق نشر|حقوق مولف|کپی رایت|مجوز کریتیو|حق مولف|واگذاری حقوق|#مالکیت معنوی|کرییتیو کامنز|حقوق مادی', ar: 'حقوق النشر|حقوق الطبع|حقوق الملكيه|رخصه المشاع|حقوق المولف|المشاع الابداعي|حقوق التاليف|#الملكيه الفكريه|ترخيص', zh: '版权声明|版權聲明|版权政策|知识共享|創用cc|創用 cc|版权归|著作权|著作權|版权协议|版权转让|版权许可|许可协议|授权书|授權書|版權歸|版权所有者|版权与', ja: '著作権|クリエイティブ コモンズ|クリエイティブコモンズ|ライセンス', ko: '저작권|크리에이티브 커먼즈|라이선스|라이센스',
  },
  'PQF2-CL-2': {
    en: 'open access|subscription|hybrid journal|access policy|freely available|free access|pay per view|subscribe', es: 'acceso abierto|acceso libre|suscripcion|libre acceso|politica de acceso', pt: 'acesso livre|acesso aberto|livre acesso|assinatura|politica de acesso|acesso publico', fr: 'acces libre|libre acces|acces ouvert|abonnement|politique d acces|en acces|accessibles gratuitement', it: 'accesso aperto|libero accesso|abbonament|open access|accesso libero', ca: 'acces obert|acces lliure|subscripcio|lliure acces', de: 'open access|freier zugang|abonnement|offener zugang|frei zuganglich|=abo|bezugsbedingung', pl: 'otwarty dostep|otwartego dostepu|otwartym dostepie|otwarty dostęp|prenumerat|open access|wolny dostep|dostep do tresci', ru: 'открытый доступ|открытого доступа|открытом доступе|подписк|свободный доступ|свободном доступе|политика доступа', uk: 'відкритий доступ|відкритого доступу|відкритому доступі|передплат|вільний доступ|вільного доступу|політика доступу', tr: 'acik erisim|abonelik|serbest erisim', id: 'akses terbuka|open access|berlangganan|akses bebas|kebijakan akses', ms: 'akses terbuka|langganan', fa: 'دسترسی آزاد|دسترسی باز|اشتراک|دسترسی رایگان|دسترسی به مقالات', ar: 'الوصول المفتوح|الوصول الحر|اشتراك|الوصول المجاني|سياسه الوصول|الاتاحه الحره|الاتاحه المفتوحه', zh: '开放获取|開放獲取|开放存取|開放存取|開放取用|开放访问|订阅|訂閱|订购|免费获取|公开获取|免費取用', ja: 'オープンアクセス|購読|定期購読|無料公開', ko: '오픈 액세스|오픈액세스|구독|원문 공개|자유이용',
  },
  'PQF2-DP-1': {
    en: 'digital preservation|long term preservation|long term archiv|lockss|clockss|portico|pkp pn|pkp preservation|preservation policy|archiving policy|permanent archiv|self archiving and preservation|digital archiv|preservation network|zenodo*archiv|electronic backup|archiving|preservation of', es: 'preservacion digital|preservacion|archivado|politica de archivo|biblioteca nacional|conservacion digital|#repositorio institucional|archivo a largo', pt: 'preservacao digital|arquivamento|politica de preservacao|rede cariniana|biblioteca nacional|preservacao', fr: 'archivage|preservation|conservation perenne|bibliotheque nationale|conservation numerique|archivage perenne|depot legal', it: 'conservazione digitale|archiviazione|conservazione a lungo|biblioteca nazionale|magazzini digitali|conservazione', ca: 'preservacio|arxivament|politica d arxiv|biblioteca de catalunya|biblioteca nacional', de: 'langzeitarchivierung|archivierung|nationalbibliothek|digitale archivierung', pl: 'archiwizac|biblioteka narodow|archiwizow|biblioteki narodow|biblioteka cyfrow|repozytori', ru: 'архивир|архивац|долгосрочн*хран|национальн*библиотек|государственная библиотека|российск*библиотек|сохранност|государственн*библиотек|архивная политика', uk: 'архівуванн|довготривал*збер|національн*бібліотек|архівац|збереженн|цифров*архів', tr: 'arsivleme|dijital arsiv|uzun sureli saklama|milli kutuphane|dijital koruma|saklama politika|arsiv politika', id: 'pengarsipan|preservasi|archiving|perpustakaan nasional|arsip digital', ms: 'pengarkiban|pemeliharaan digital', fa: 'آرشیو دیجیتال|آرشیو بلند|حفظ دیجیتال|خط مشی آرشیو|بایگانی|سیاست آرشیو|کتابخانه ملی|آرشیو', ar: 'الحفظ الرقمي|الارشفه|ارشفه|المكتبه الوطنيه|حفظ المحتوي', zh: '数字保存|數位保存|长期保存|長期保存|数字存档|国家图书馆|國家圖書館|归档政策|典藏|存档政策|数字归档|存檔', ja: '長期保存|国立国会図書館|アーカイブ|電子アーカイブ|jxiv', ko: '디지털 보존|장기 보존|국립중앙도서관|아카이빙|보존 정책',
  },
  'PQF2-RG-1': {
    en: 'publication frequency|frequency of publication|=biannual|=biannually|=quarterly|=monthly|=bimonthly|=bi monthly|twice a year|two issues|three issues|four issues|six issues|issues per year|issues a year|published annually|=semiannual|=semi annual|=annually|continuous publication|published continuously|publication schedule|times a year|per year|=triannual|publishing frequency|rolling basis|once a year|issues annually|times per year|each year|every six months|every three months|every four months', es: 'frecuencia de publicacion|periodicidad|semestral|trimestral|cuatrimestral|publicacion continua|bimestral|anualmente|numeros al ano|numeros por ano|numero anual|de caracter anual|dos numeros|mensual|veces al ano', pt: 'periodicidade|frequencia de publicacao|semestral|trimestral|quadrimestral|fluxo continuo|publicacao continua|bimestral|anualmente|publicacao anual|edicoes por ano|numeros por ano|periodicidade anual|mensal', fr: 'periodicite|semestriel|trimestriel|annuel|frequence de publication|numeros par an|deux numeros|parait|flux continu|publication en continu|fois par an|un numero par an', it: 'periodicita|semestrale|trimestrale|quadrimestrale|frequenza di pubblicazione|cadenza|annuale|fascicoli all anno|numeri all anno|pubblicazione continua', ca: 'periodicitat|semestral|trimestral|frequencia de publicacio|publicacio anual|numeros l any|anualment|periodicitat anual', de: 'erscheinungsweise|erscheint*jahr|vierteljahr|halbjahr|jahrlich|erscheinungsrhythmus|ausgaben pro jahr|erscheint*mal|publikationsfrequenz|laufend*erschein', pl: 'czestotliwosc|częstotliwosc|częstotliwość|kwartalnik|polrocznik|półrocznik|rocznik|dwumiesiecznik|ukazuje sie|miesiecznik|ukazuje się|półrocz|dwa razy w roku|cztery razy w roku', ru: 'периодичность|раза в год|раз в год|ежеквартальн|номера в год|выходит*год|ежемесячн|выпусков в год|номеров в год|график выхода', uk: 'періодичність|рази на рік|разів на рік|щокварт|раз на рік|номери на рік|випуски на рік|виходить', tr: 'yayin sikligi|yilda iki|yilda dort|yilda uc|yilda bir|yayin periyodu|yayin araligi|yilda 2|yilda 4|yilda 3|yilda alti|yilda*kez|yilda*sayi|yayın sıklığı', id: 'frekuensi penerbitan|frekuensi terbit|dua kali setahun|kali setahun|kali dalam setahun|terbit setiap|dua kali dalam|diterbitkan*kali|tiga kali|empat kali|terbit*kali|frekuensi|per tahun|dalam satu tahun', ms: 'kekerapan penerbitan|dua kali setahun|kali setahun', fa: 'دوفصلنامه|فصلنامه|دو فصلنامه|ماهنامه|دوره انتشار|ترتیب انتشار|تناوب انتشار|سالنامه|فاصله انتشار|فصلی|نوبت چاپ|دوره چاپ', ar: 'دوريه النشر|نصف سنويه|فصليه|مرتين في السنه|تصدر*سن|سنويا|ربع سنويه|نصف سنوي|شهريه|سنويه|تكرار النشر', zh: '出版周期|出版週期|月刊|季刊|双月刊|雙月刊|半年刊|旬刊|年刊|出版频率|出版頻率|刊期|每年出版|半月刊|周刊|發行頻率|发行周期', ja: '発行頻度|年2回|年1回|年4回|隔月|季刊|刊行頻度|月刊|年刊|随時*公開|年3回|年2|年1|年6回|発行回数', ko: '발행 주기|연 2회|연 4회|계간|발간 주기|발행 횟수|연 3회|연2회|연4회|연3회|년 4회|년 2회|매년|격월|발행일|발간일|월간|반년간',
  },
  'PQF2-CR-1': {
    en: 'retraction|correction policy|corrections policy|erratum|errata|corrigend|corrections and|expression of concern|correction and retraction|withdrawal policy|article withdrawal|post publication correction|corrections or', es: 'retractacion|fe de errata|correcciones y|politica de correccion|retracciones|retraccion|errata|politica de retiro', pt: 'retratacao|errata|politica de correcao|retratacoes|correcoes e|despublicacao', fr: 'retractation|erratum|corrections et|politique de correction|errata|rectificatif', it: 'ritrattazion|errata corrige|correzioni|ritiro di articol|errata', ca: 'retractacio|fe d errates|correccions|errades', de: 'erratum|zuruckziehung|korrektur|corrigendum|errata|retraktion|widerruf', pl: 'wycofan|sprostowan|errat|korekt*artyku|retrakcj', ru: 'отзыв стат|ретракц|исправлен|отзыва стат|отзыв публикац|ретрагир|изъяти', uk: 'відкликан|ретракц|виправлен|вилученн', tr: 'geri cekme|duzeltme politika|makale geri|erratum|duzeltme|geri cekil', id: 'penarikan artikel|retraksi|koreksi|pencabutan|ralat|retraction|penarikan naskah|erratum', ms: 'penarikan balik|ralat', fa: 'سلب اعتبار|بازپس گیری|اصلاحیه|پس گرفتن مقاله|انصراف|رد اعتبار|باز پس گیری|اصلاح مقال|حذف مقاله', ar: 'سحب البحث|سحب المقال|التصحيح|سحب البحوث|تصحيح الاخطاء|سحب الابحاث|التراجع عن|سحب', zh: '撤稿|勘误|勘誤|更正声明|撤回|更正与|更正政策|更正和|更正及|撤銷|撤销', ja: '撤回|訂正|正誤|取り下げ|取下げ', ko: '논문 철회|논문철회|정정|게재 취소|철회|게재취소|정오표',
  },
  'PQF2-CA-1': {
    en: 'complaint|appeal|grievance|dispute resolution', es: 'quejas|apelacion|reclamacion|reclamo|inconformidad|denuncias|controversias', pt: 'reclamac|recurso*decis|apelac|queixa|contestac|denuncias', fr: 'reclamation|plainte|recours|procedure d appel|faire appel|litige|contestation', it: 'reclami|ricorso|ricorsi|reclamo|appello|contestazion', ca: 'queixes|apel lacions|reclamacions|al legacions|queixa', de: 'beschwerde|einspruch|widerspruch|streitfall', pl: 'skarg|odwolan|reklamacj|odwołan|zażalen', ru: 'жалоб|апелляц|претензи|спорных|конфликтных ситуаций|обжалов', uk: 'скарг|апеляц|оскаржен|претензі', tr: 'sikayet|itiraz', id: 'keluhan|pengaduan|banding|complaint|aduan', ms: 'aduan|rayuan', fa: 'شکایت|تجدید نظر|اعتراض|رسیدگی به شکایات|تجدیدنظر', ar: 'الشكاوي|شكوي|الطعون|التظلم|شكاوي|الاعتراض|التظلمات|الاستيناف', zh: '投诉|投訴|申诉|申訴|异议|異議|申覆|举报|檢舉|检举', ja: '苦情|異議申|不服申|異議', ko: '이의 신청|이의신청|이의 제기|불만|이의제기|재심',
  },
  'PQF2-CI-1': {
    en: 'conflict of interest|conflicts of interest|competing interest|conflicting interest|conflict of interests|declaration of interest', es: 'conflicto de interes|conflictos de interes|conflicto de intereses', pt: 'conflito de interes|conflitos de interes', fr: 'conflit d interet|conflits d interet|conflits d interets|liens d interet', it: 'conflitto di interes|conflitti di interes|conflitto d interes', ca: 'conflicte d interes|conflictes d interes', de: 'interessenkonflikt', pl: 'konflikt interes|konfliktu interes|konflikty interes|konfliktow interes|konfliktów interes|konflikcie interes', ru: 'конфликт интерес|конфликта интерес|конфликты интерес|конфликте интерес|конфликтов интерес', uk: 'конфлікт інтерес|конфлікту інтерес|конфлікти інтерес', tr: 'cikar catisma|cikar cakisma', id: 'konflik kepentingan|benturan kepentingan|conflict of interest|konflik* kepentingan', ms: 'konflik kepentingan', fa: 'تعارض منافع|تضاد منافع', ar: 'تضارب المصالح|تعارض المصالح', zh: '利益冲突|利益衝突|利益相关|利益迴避|利益声明', ja: '利益相反|利害関係|=coi', ko: '이해 상충|이해상충|이해관계|이해충돌|이해 충돌',
  },
  'PQF2-DM-1': {
    en: 'data availability|data sharing|data policy|#research data|data accessibility|data access and retention|data access|data deposition|availability of data|#open data|fair principles|raw data|data and materials', es: 'disponibilidad de datos|datos abiertos|datos de investigacion|politica de datos|compartir datos|acceso a los datos|disponibilidad de los datos|ciencia abierta', pt: 'disponibilidade de dados|dados abertos|dados de pesquisa|compartilhamento de dados|disponibilidade dos dados|ciencia aberta|dados da pesquisa|acesso aos dados', fr: 'disponibilite des donnees|partage des donnees|donnees de recherche|donnees de la recherche|acces aux donnees|donnees ouvertes|science ouverte', it: 'disponibilita dei dati|dati della ricerca|accesso ai dati|condivisione dei dati|conservazione dei dati|dati di ricerca', ca: 'disponibilitat de dades|dades de recerca|dades obertes|dades de la recerca|acces a les dades|ciencia oberta', de: 'forschungsdaten|datenverfugbarkeit|verfugbarkeit der daten|zugang zu daten|datenzugang', pl: 'dane badawcz|danych badawcz|udostepniani* danych|dostep do danych|dostepnosc danych|dostęp do danych|dostępność danych', ru: 'доступность данных|доступ к данным|обмен данными|исследовательски* данн|данные исследован|открытые данные|хранение данных|доступности данных', uk: 'доступність даних|доступ до даних|обмін даними|дослідницьк* дан|дані дослідж|зберігання даних|відкриті дані', tr: 'veri paylasim|veri erisim|veri politika|arastirma verileri|verilere erisim|veri saklama|veri kullanilabilir', id: 'ketersediaan data|berbagi data|akses data|data penelitian|akses dan retensi data|data availability|data access', ms: 'ketersediaan data|perkongsian data', fa: 'دسترسی به داده|اشتراک داده|داده های پژوهش|داده های خام|در دسترس بودن داده|اشتراک گذاری داده|داده های تحقیق', ar: 'توافر البيانات|مشاركه البيانات|بيانات البحث|اتاحه البيانات|الوصول الي البيانات|توفر البيانات', zh: '数据可用性|数据共享|數據共享|数据政策|数据获取|原始数据|研究数据|資料共享|研究資料|數據可用性|数据可得性|原始數據|数据开放', ja: 'データ共有|研究データ|データ公開|データの利用可能性|データポリシー', ko: '데이터 공유|연구 데이터|연구데이터|데이터 가용성|원자료|데이터 이용',
  },
  'PQF2-AI-1': {
    en: 'artificial intelligence|generative ai|chatgpt|large language model|ai assisted|use of ai|ai tools|ai policy|ai generated|=genai|=llms', es: 'inteligencia artificial', pt: 'inteligencia artificial', fr: 'intelligence artificielle|ia generative', it: 'intelligenza artificiale', ca: 'intel ligencia artificial', de: 'kunstliche intelligenz|kunstlicher intelligenz|ki tools|generative ki|ki gestutzt|ki generiert', pl: 'sztucznej inteligencji|sztuczna inteligencja|sztuczną inteligencj', ru: 'искусственного интеллекта|искусственный интеллект|нейросет|генеративн', uk: 'штучного інтелекту|штучний інтелект|генеративн', tr: 'yapay zeka', id: 'kecerdasan buatan|artificial intelligence|kecerdasan artifisial|=ai generatif', ms: 'kecerdasan buatan', fa: 'هوش مصنوعی', ar: 'الذكاء الاصطناعي|ذكاء اصطناعي', zh: '人工智能|人工智慧|大语言模型|大語言模型|chatgpt|aigc|生成式', ja: '生成ai|生成系ai|人工知能|chatgpt|aiツール|aiの利用|aiの使用', ko: '인공지능|생성형|chatgpt|ai 활용|ai 사용',
  },
  'PQF2-PA-1': {
    en: 'founder and publisher|#publisher|publisher is|name of publisher|name of the publisher|published by|=owner|owned by|#ownership|publishing house|copyright holder', es: 'editorial universi|entidad editora|editada por|publicada por|institucion editora|editado por|publicado por|entidad editorial', pt: 'publicada por|#=editora|publicado por|entidade publicadora|publicacao do|publicacao da|instituicao editora|entidade responsavel', fr: '#=editeur|publiee par|publie par|editee par|maison d edition|proprietaire', it: '#=editore|pubblicata da|edita da|casa editrice|proprietario', ca: 'editada per|publicada per|entitat editora', de: '#verlag|herausgegeben von|impressum|#verantwortlich', pl: 'wydawca|#wydawnictwo|wydawany przez|wydawcą', ru: 'издатель|учредител|#издательство', uk: 'видавець|засновник|#видавництво|видавц', tr: 'yayinci|sahibi|yayimlanan|yayinlayan|imtiyaz sahibi', id: 'penerbit|diterbitkan oleh|dikelola oleh|published by|#publisher|publisher is|name of publisher|name of the publisher', ms: 'penerbit|diterbitkan oleh', fa: 'ناشر|صاحب امتیاز', ar: 'الناشر|تصدر عن|يصدرها|جهه النشر', zh: '主办单位|主辦單位|出版社|出版商|主办|主管单位|出版者|出版单位|出版單位|發行人|主辦|发行单位|出版机构', ja: '発行者|発行所|出版社|発行元|編集 発行', ko: '발행처|출판사|발행인|발행기관',
  },
  'PQF2-PA-2': {
    en: 'contact us|=contact|contacts|contact information|principal contact|editorial office|correspondence address|mailing address|e mail|=email|telephone', es: 'contacto|correo electronico|contactenos|direccion postal|telefono', pt: 'contato|contacto|endereco|e mail|telefone|fale conosco', fr: 'nous contacter|contact|adresse postale|courriel|coordonnees', it: 'contatti|contatto|recapiti|indirizzo', ca: 'contacte|correu electronic', de: 'kontakt|impressum|anschrift|e mail', pl: 'kontakt|adres redakcji', ru: 'контакт|адрес редакции|электронная почта|телефон', uk: 'контакт|адреса редакц|електронна пошта|телефон', tr: 'iletisim|e posta', id: 'kontak|hubungi kami|alamat redaksi|surel', ms: 'hubungi', fa: 'تماس با ما|تماس|نشانی|پست الکترونیک|تلفن', ar: 'اتصل بنا|للتواصل|البريد الالكتروني|معلومات الاتصال|جهه الاتصال|تواصل معنا', zh: '联系我们|聯絡我們|联系方式|聯絡方式|联系地址|编辑部地址|邮箱|联系电话|電子郵件|电子邮件|聯絡人|電話', ja: '問い合わせ|連絡先|お問合せ|お問い合わせ', ko: '문의|연락처|이메일|전화',
  },
}

/** Link texts that lead to pages where several policies are usually kept. */
const HUBS = 'about|overview|the journal|presentation|la revue|la revista|presentacion|apresentacao|la rivista|presentazione|chi siamo|ethic|etica|ethique|zeitschrift|policies|policy|editorial polic|journal polic|journal info|for authors|information for|instructions|guidelines|submissions|journal information|acerca de|politicas|politica|sobre|a propos|politiques|informazioni|info|normas|normes|normativa|uber uns|uber die|o czasopismie|polityka|zasady|о журнале|политика|редакционная политика|про журнал|політика|редакційна політика|hakkinda|politikalar|politika|tentang|kebijakan|درباره|سیاست|خط مشی|راهنما|عن المجله|سياسات|حول|سياسه|关于|關於|政策|简介|指南|须知|について|規程|ポリシー|소개|규정|정책|안내'

/** Wording that says something about charging: a sum, or that something is or is not charged. */
const CHARGE = /(?<![\p{L}])(no|not|free|without|waiv\p{L}*|pays?|paid|charge[sd]?|usd|eur|gbp|sin|gratuit\p{L}*|nao|isent\p{L}*|sem|sans|aucune?|ne|non|nessun\p{L}*|senza|cap|sense|kein\p{L}*|kosten(los|frei)|nie|bezplat\p{L}*|не|бесплатн\p{L}*|без|безкоштовн\p{L}*|безоплатн\p{L}*|руб\p{L}*|грн|tl|alinma\p{L}*|yok\p{L}*|odeme\p{L}*|tidak|bebas|idr|rp|dikenakan)(?![\p{L}])|ندارد|نمی|دریافت می|ریال|تومان|لا |دینار|دولار|جنیه|不收|免|收取|支付|元|円|無料|不要|없|무료|\d ?원|만원/u
export const mentionsCharge = normalized => CHARGE.test(normalized)

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/
const ARABIC = /[\u0600-\u06ff]/

/** Lower case, no Latin accents, one form per Arabic/Persian letter, punctuation as single spaces. */
export function normalizeText(text) {
  return String(text ?? '').normalize('NFKD')
    .replace(/([A-Za-z])\p{M}+/gu, '$1')
    .normalize('NFC').toLowerCase()
    .replace(/\u0131/g, 'i').replace(/i\u0307/g, 'i').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/đ/g, 'd')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىيئ]/g, 'ی').replace(/ك/g, 'ک').replace(/[ةۀ]/g, 'ه').replace(/ؤ/g, 'و')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function toRegex(raw) {
  let term = raw.trim().replace(/^#/, '')
  const whole = term.startsWith('=')
  if (whole) term = term.slice(1)
  const parts = term.split('*').map(p => normalizeText(p)).filter(Boolean)
  if (!parts.length) return null
  const open = CJK.test(term) || ARABIC.test(term)
  return (open ? '' : '(?<![\\p{L}\\p{N}])') + parts.join('.{0,40}?') + (whole ? '(?![\\p{L}\\p{N}])' : '')
}

const compileList = list => new RegExp(list.map(toRegex).filter(Boolean).sort((a, b) => b.length - a.length).join('|'), 'u')

const listOf = byLang => Object.values(byLang).flatMap(s => s.split('|'))
const COMPILED = Object.fromEntries(Object.entries(T).map(([id, byLang]) => [id, compileList(listOf(byLang))]))
const IN_SENTENCE = Object.fromEntries(Object.entries(T).map(([id, byLang]) => [id, compileList(listOf(byLang).filter(t => !t.trim().startsWith('#')))]))
const HUB_RE = compileList(HUBS.split('|'))

export const TERM_CRITERIA = Object.freeze(Object.keys(T))
export const termLanguages = id => Object.keys(T[id])

/** The matched wording in normalized text, or null. `sentence`: the text is running text, not a heading, title or link. */
export function matchTerm(id, normalized, { sentence = false } = {}) {
  const m = (sentence ? IN_SENTENCE : COMPILED)[id].exec(normalized)
  return m ? { term: m[0], index: m.index } : null
}
export const isHubText = normalized => HUB_RE.test(normalized)

const NAMES = { english: 'en', spanish: 'es', castilian: 'es', portuguese: 'pt', french: 'fr', italian: 'it', catalan: 'ca', valencian: 'ca', german: 'de', polish: 'pl', russian: 'ru', ukrainian: 'uk', turkish: 'tr', indonesian: 'id', malay: 'ms', persian: 'fa', farsi: 'fa', arabic: 'ar', chinese: 'zh', japanese: 'ja', korean: 'ko' }

/** ISO 639-1 codes from a record's language field ("English; Chinese", "en"); an unknown name is kept as written. */
export function languageCodes(field) {
  return [...new Set(String(field ?? '').split(/[;,/|]+/).map(s => s.trim().toLowerCase()).filter(Boolean).map(s => NAMES[s.split(' ')[0]] ?? s.slice(0, s.length === 5 && s[2] === '-' ? 2 : undefined)))]
}
