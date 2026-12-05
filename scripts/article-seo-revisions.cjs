// Read-only by default. Publishing requires --apply and optimistic checks on every article.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const PROJECT = "piklance-c2651";
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const ORIGIN = "https://piklance.com";
const link = (id, label) => `[${label}](${ORIGIN}/article.html?id=${id})`;
const pairs = {
  "09w1BuU5KbPi7HZFPI0D": [["xxKeTwqHOG1q7H9pjgRt", "الفرق بين الشعار والهوية البصرية"], ["gLAoAnKdtcQI003Z1eAo", "اختيار موقع تعريفي أو متجر إلكتروني"]],
  "6Wu5fa9jVNNdGAfRPElv": [["dpdmvyUGgbQfYeKGhQT3", "بناء معرض أعمال قبل أول عميل"], ["YkojrZjcDyxmu7h0rCI0", "كتابة وصف خدمتك الأولى"]],
  "6jAlrr5zomIoovHcbLq4": [["xxKeTwqHOG1q7H9pjgRt", "تحديد نطاق الهوية البصرية"], ["OVYtPGaSgMQWnCp5ZPZv", "مراجعة ملفات التصميم قبل الطباعة"]],
  "8gihgExXTOl1Vc1K71zg": [["6Wu5fa9jVNNdGAfRPElv", "بدء العمل الحر في سوريا"], ["dpdmvyUGgbQfYeKGhQT3", "تجهيز نماذج أعمالك الأولى"]],
  "ADsdaEFcCeRvHXsE7zBG": [["deg5DqTqdg0OPfVaQNkn", "كتابة سكربت فيديو قصير"], ["09w1BuU5KbPi7HZFPI0D", "اختيار مستقل مناسب للتنفيذ"]],
  "OVYtPGaSgMQWnCp5ZPZv": [["6jAlrr5zomIoovHcbLq4", "صياغة ملاحظات واضحة للمصمم"], ["xxKeTwqHOG1q7H9pjgRt", "الفرق بين الشعار والهوية"]],
  "Uxst4wOn5uUnnY7em2bI": [["dpdmvyUGgbQfYeKGhQT3", "تحويل مهاراتك إلى معرض أعمال"], ["YkojrZjcDyxmu7h0rCI0", "وصف خدمة واضحة النطاق"]],
  "YkojrZjcDyxmu7h0rCI0": [["dpdmvyUGgbQfYeKGhQT3", "اختيار نماذج مناسبة لمعرض أعمالك"], ["6Wu5fa9jVNNdGAfRPElv", "خطوات البدء بالعمل الحر"]],
  "deg5DqTqdg0OPfVaQNkn": [["ADsdaEFcCeRvHXsE7zBG", "تجهيز طلب التعليق الصوتي"], ["isqvC0KoffmCwewfteCo", "ربط الفيديو بخطة محتوى شهرية"]],
  "dpdmvyUGgbQfYeKGhQT3": [["YkojrZjcDyxmu7h0rCI0", "صياغة وصف الخدمة المرتبطة بالمعرض"], ["Uxst4wOn5uUnnY7em2bI", "تطوير مهاراتك في العمل الحر"]],
  "gLAoAnKdtcQI003Z1eAo": [["kmOHSIOClnME4tBbnmSy", "فحص الموقع قبل اعتماد التسليم"], ["09w1BuU5KbPi7HZFPI0D", "اختيار المستقل المناسب لمشروعك"]],
  "isqvC0KoffmCwewfteCo": [["deg5DqTqdg0OPfVaQNkn", "تحويل فكرة المحتوى إلى سكربت فيديو"], ["09w1BuU5KbPi7HZFPI0D", "اختيار مستقل لتنفيذ الخطة"]],
  "kmOHSIOClnME4tBbnmSy": [["gLAoAnKdtcQI003Z1eAo", "تحديد نوع الموقع قبل طلبه"], ["09w1BuU5KbPi7HZFPI0D", "تقييم المستقل قبل التعاقد"]],
  "uTkuyC1qzjlReChHcKiU": [["09w1BuU5KbPi7HZFPI0D", "اختيار مستقل مناسب"], ["6Wu5fa9jVNNdGAfRPElv", "خطوات بدء العمل الحر في سوريا"]],
  "xxKeTwqHOG1q7H9pjgRt": [["6jAlrr5zomIoovHcbLq4", "تنظيم ملاحظاتك على التصميم"], ["OVYtPGaSgMQWnCp5ZPZv", "تجهيز ملفات الهوية للطباعة"]]
};
const profitMain = new Set(["العمل الحر والخدمات المعرفية المتخصصة", "التجارة الإلكترونية واللوجستيات الرقمية", "القسم الثالث: هندسة التسويق بالعمولة وبناء شبكات الإحالة", "اقتصاد المعرفة وتسييل الأصول الرقمية اللاملموسة", "صناعة المحتوى الإعلامي والربح من الجماهير الرقمية", "القسم السادس: استراتيجيات تحصين وتأمين رحلتك في الفضاء الرقمي", "خريطة الطريق المقترحة للانتقال الفعلي من مرحلة النظرية إلى التطبيق"]);
const profitSub = new Set(["الهندسة البرمجية وتطوير النظم الرقمية", "التصميم الإبداعي والهندسة البصرية", "التسويق الرقمي وهندسة النمو", "صناعة المحتوى المتخصص والكتابة الإعلانية", "التجارة الإلكترونية المحلية بنظام الدفع عند الاستلام", "النموذج المتطور للدروبشيبينغ ونظم التوريد العابرة للحدود", "الطباعة عند الطلب وتسييل الأصول الفنية الرقمية", "التسويق عبر مراجعات المنتجات والمدونات المتخصصة", "التسويق بالعمولة للبرمجيات والخدمات السحابية ذات الاشتراكات المتكررة", "التسويق بالعمولة", "هندسة الدورات التدريبية والمنصات التعليمية المفتوحة", "التأليف الرقمي والنشر الذاتي عبر الإنترنت", "صناعة وبيع القوالب والأدوات المساعدة لرفع الإنتاجية", "إمبراطورية الفيديوهات والربح من البرامج الإعلانية للشبكات الكبرى", "التدوين المتخصص وصناعة الكيانات الإعلامية الرقمية المستقلة", "النشرات البريدية المدفوعة وقوة التواصل المباشر مع الجمهور", "تفكيك وفضح أوهام الثراء السريع والنصب الرقمي الشائع", "التأسيس القانوني والمالي السليم لاستلام أرباحك الدولية والمحلية"]);
const platformBody = `تجمع منصة PikLance الخدمات الرقمية ومقدميها في مكان واحد، ليتمكن صاحب المشروع من مقارنة الخدمات واختيار ما يلائم احتياجه، ويتمكن المستقل من عرض مهاراته ونماذج أعماله. يشرح هذا الدليل طريقة البداية وما يجب مراجعته قبل الشراء أو نشر خدمة؛ ولا يعد بدخل محدد أو نجاح مضمون.

## ماذا تقدم منصة PikLance؟
تعتمد تجربة المنصة على خدمات منشورة يحدد مقدمها الوصف والسعر ومدة التسليم. يستطيع العميل تصفح الخدمات وملفات المستقلين قبل اختيار الخدمة المناسبة. وجود حساب أو خدمة لا يعني ضمان الحصول على طلبات؛ جودة العمل ووضوح العرض وملاءمته لحاجة العميل عوامل مهمة في القرار.

توجد في المنصة أدوات للطلبات والمحفظة والتواصل والدعم. استخدم المعلومات المعروضة في الخدمة والسياسات الحالية مرجعاً للاتفاق، ولا تعتمد على وعود تسويقية عامة أو رسائل خارج المنصة.

## البداية كمستقل: مهارة واضحة ونماذج مرتبطة بالخدمة
اختر مهارة تستطيع تنفيذها بالفعل، ثم جهز أمثلة تشرح نوع العمل الذي تقدمه. يمكن استخدام أعمال تدريبية مع توضيح طبيعتها، دون نسب نتائج أو عملاء غير حقيقيين إليها. مثال: إذا كنت تعرض تصميم منشورات، اعرض مجموعة مترابطة واذكر المقاسات والملفات التي ستسلمها.

أكمل بيانات الحساب واتبع خطوات توثيق حساب المستقل المعروضة أثناء التسجيل والمراجعة. التوثيق جزء من إجراءات المنصة، وليس دليلاً على أن كل عمل مناسب لكل عميل أو ضماناً لنتيجته. استخدم بياناتك الحقيقية، واقرأ سياسة الخصوصية قبل رفع الوثائق المطلوبة.

عند إضافة الخدمة، وضح المطلوب من العميل وما يشمله السعر وموعد التسليم وعدد التعديلات. لا تضف مهاماً مبهمة يصعب الاتفاق على اكتمالها. إذا احتاج العميل عملاً مختلفاً، ناقش النطاق قبل البدء بدلاً من افتراض أن كل طلب إضافي مشمول.

## البداية كعميل: قارن نطاق التنفيذ لا السعر وحده
حدد هدف الخدمة واستخداماتها قبل المقارنة. في طلب تصميم هوية مثلاً، يختلف تسليم شعار فقط عن تسليم ملفات للطباعة واستخدامات رقمية. اكتب ما تحتاجه تحديداً، وراجع الأمثلة المنشورة، واسأل عن أي نقطة غير واضحة قبل الشراء.

راجع ملف المستقل ونماذجه وتفاصيل الخدمة والتقييمات المتاحة، دون الاعتماد على الشارة أو عدد التقييمات وحدهما. مثال آخر: عند طلب موقع إلكتروني، حدد الصفحات والنماذج المطلوبة ومن يجهز النصوص والصور، ثم اتفق على معيار عملي للاستلام.

اختر موعداً يمكن للطرفين الالتزام به، وأرسل المواد اللازمة في الوقت المتفق عليه. لا توجد منصة تستطيع ضمان أعلى جودة أو منع كل تأخير؛ وضوح الاتفاق والتواصل المبكر يساعدان على معالجة الاختلافات.

## المحفظة والدفع والسحب: راجع الحالة والسياسات الحالية
تتيح المنصة شحن المحفظة وطلب السحب عبر وسيلة شام كاش وفق الخطوات والحدود المعروضة في لوحة الحساب. التحويلات الحالية تحتاج مراجعة ومعالجة يدوية؛ رفع الإيصال أو إرسال طلب السحب لا يعني أن الموافقة تمت فوراً.

راجع قيمة الطلب ورصيد المحفظة والحالة الظاهرة قبل المتابعة، واحتفظ برقم العملية عند التواصل مع الدعم. العمولة والمزايا المرتبطة بالحساب تُراجع في إعدادات المنصة وتفاصيل الطلب؛ لا نفترض أن العمولة هي الأقل في السوق أو أنها ثابتة لكل الحسابات.

تُحجز قيمة الطلب المدفوع وفق مسار الطلب، وتخضع إجراءات التسليم والاعتراض والتحرير للسياسات المعلنة. اقرأ هذه السياسات قبل الاعتماد، ولا تعتبر وجود نظام حجز للرصيد المالي ضماناً مطلقاً أو بديلاً عن تحديد متطلباتك بوضوح.

## الشارات والمزايا ليست وعداً تلقائياً بالطلبات
توجد شارات ورتب يمكن عرضها على الملفات بحسب شروطها وإعدادات الإدارة. راجع الوصف الحالي لأي شارة أو كود قبل الاعتماد على مزاياه. لا يَعِد هذا المقال بشارة تلقائية لكل تسجيل أو بهدايا عينية أو بشهادات اعتماد أو بترتيب ثابت في النتائج.

## استخدم المدونة لتحسين خطوات العمل
تضم المدونة أدلة تساعد على إعداد طلب واضح، وبناء معرض أعمال، وكتابة وصف الخدمة ومراجعة التسليم. استخدمها كنقطة بداية، ثم طبق ما يناسب نوع مشروعك وقدراتك. المعلومات التعليمية لا تلغي شروط الاستخدام أو سياسة النزاعات أو الاتفاق المحدد داخل الطلب.

ابدأ بقراءة تفاصيل الخدمات المتاحة أو بتجهيز نماذجك ووصف خدمتك. إذا بقيت نقطة غير واضحة في الدفع أو حالة الطلب، راجع السياسات ومركز الدعم بدلاً من الاعتماد على توقعات غير مكتوبة.`;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const plain = fields => Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, value.stringValue ?? (value.integerValue !== undefined ? Number(value.integerValue) : value.booleanValue ?? (value.arrayValue ? (value.arrayValue.values || []).map(v => v.stringValue) : value.timestampValue))]));
function revise(id, metadata, original) {
  if (!pairs[id]) throw new Error("Article is not in the reviewed inventory");
  const patch = {};
  let body = original;
  if (id === "6Wu5fa9jVNNdGAfRPElv") {
    patch.title = "كيف تبدأ العمل الحر في سوريا؟ خطوات عملية للمبتدئين";
    const replacements = [
      ["هل حلمت يوماً", "لبدء العمل الحر في سوريا، اختر مهارة تستطيع تقديمها، وجهز نماذج توضّح مستواك، ثم اكتب خدمة واضحة النطاق. يساعدك هذا الدليل على ترتيب هذه الخطوات والتعامل مع أول عميل، دون وعد بمبلغ محدد أو مدة ثابتة لتحقيق الدخل."],
      ["أجمل ما في العمل الحر", "تختلف متطلبات العملاء والمنصات حسب نوع العمل وبلد الإقامة وإجراءات التحقق. اقرأ شروط المنصة، واعرض مهارات تستطيع إثباتها بأمثلة حقيقية."],
      ["إذا شعرت أنك لا تملك", "إذا لم تكن تملك مهارة جاهزة للبيع، اختر مجالاً واحداً وتدرّب على مهمة صغيرة قابلة للتقييم. تختلف مدة التعلم بين الأشخاص والتخصصات؛ قارن نماذجك بمتطلبات الخدمة واطلب ملاحظات قبل عرضها للعملاء."],
      ["بعد أن تحدد مهارتك", "بعد تحديد مهارتك، قارن المنصات التي تستطيع استخدامها فعلاً من بلدك. راجع متطلبات التسجيل والتحقق ووسائل الدفع والسحب والشروط الحالية لدى كل منصة، بدلاً من الاعتماد على معلومات قديمة عن إتاحة خدمة دولية بعينها."],
      ["هنا تظهر أهمية المنصات", "يمكنك على PikLance عرض خدمة بسعر ونطاق واضحين، ومراجعة وسائل شحن المحفظة والسحب المحلية المتاحة في لوحة الحساب. تحتاج بعض الخطوات إلى مراجعة يدوية؛ تحقق من الحالة والحدود المعروضة قبل متابعة العملية."],
      ["السعر في البداية يجب", "قارن السعر بالوقت والجهد ونطاق التسليمات. يمكنك البدء بخدمة صغيرة بسعر مناسب لقدرتك، دون بيع عمل لا تستطيع تنفيذه أو تخفيض السعر إلى مستوى لا يغطي وقتك. الهدف بناء تجربة يمكن إنجازها جيداً، لا جمع تقييمات بأي ثمن."],
      ["السمعة هي كل شيء", "تساعد التجربة الجيدة على بناء الثقة، لكنها لا تضمن إحالات أو طلبات جديدة بعدد محدد. سلم العمل المتفق عليه، وتواصل باحترام، وناقش ملاحظات العميل ضمن النطاق المحدد."],
      ["بعد أن تسلم الخدمة", "بعد اكتمال الطلب، يمكن للعميل كتابة تقييم صادق وفق آلية المنصة. لا تطلب تقييماً غير حقيقي ولا تعد بترتيب مضمون مقابل زيادة التقييمات؛ ركز على تحسين الخدمة والالتزام بالاتفاق."],
      ["بعد أن تبيع أول 10", "عندما تتضح قدرتك على تنفيذ الطلبات ويصبح لديك وقت مناسب، يمكنك إضافة خدمات مرتبطة بتخصصك. اجعل كل خدمة مفهومة ومستقلة في نطاقها، ولا تتوسع على حساب جودة الطلبات القائمة."],
      ["ارفع أسعارك. نعم", "راجع أسعارك عندما يتغير نطاق العمل أو وقت التنفيذ أو مستوى خبرتك. وضح التسليمات وأسباب اختلاف العروض؛ لا توجد نسبة موحدة أو زيادة تلقائية تناسب كل مستقل."],
      ["العمل الحر ليس طريقاً", "العمل الحر مسار مهني يحتاج تعلماً وتنظيماً وتواصلاً، وقد يتأخر الحصول على أول طلب. ابدأ بما تملكه من مهارة وأدوات مناسبة، وتأكد من قدرتك على تنفيذ الخدمة قبل الوعد بها."],
      ["سجل في PikLance اليوم.", "جهّز نموذجاً يوضح مهارتك، واكتب وصف خدمة يمكن للعميل فهمه ومقارنة تسليماته. راجع المتطلبات والسياسات عند التسجيل، ثم تابع تحسين عرضك بناءً على ملاحظات فعلية."],
      ["هل أنت مستعد", "خطوتك التالية هي إعداد نموذج أعمال ووصف خدمة واضحين، لا ملاحقة رقم دخل مضمون."]
    ];
    body = body.split(/\r?\n/).map(line => replacements.find(([prefix]) => line.trim().startsWith(prefix))?.[1] || line).join("\n");
    body = body.split("\n").map(line => /^(الخطوة (?:الأولى|الثانية|الثالثة|الرابعة|الخامسة)|لماذا العمل الحر|خاتمة:)/.test(line.trim()) ? `## ${line.trim()}` : line).join("\n");
  }
  if (id === "uTkuyC1qzjlReChHcKiU") {
    patch.title = "منصة PikLance للخدمات الرقمية: دليل البدء للعملاء والمستقلين";
    patch.excerpt = "دليل عملي للتعرف إلى خدمات PikLance وتجهيز حساب المستقل واختيار الخدمة ومراجعة المحفظة والدفع والسحب والسياسات قبل بدء الطلب.";
    body = platformBody;
  }
  if (id === "8gihgExXTOl1Vc1K71zg" || id === "Uxst4wOn5uUnnY7em2bI") {
    patch.title = id === "8gihgExXTOl1Vc1K71zg"
      ? "الربح من الإنترنت في 2026: مجالات العمل ومتطلبات البداية"
      : "العمل الحر وتطوير المهارات: خطة عملية للتعلم وبناء الخبرة";
    body = body.split(/\r?\n/).map((line, index) => {
      const value = line.trim();
      if (index === 0 && value === metadata.title.trim()) return "";
      const main = profitMain.has(value) || /^(?:أولاً|ثانياً|ثالثاً|رابعاً|خامساً|سادساً|سابعاً|ثامناً):/.test(value);
      const sub = profitSub.has(value) || (id === "Uxst4wOn5uUnnY7em2bI" && /^\d+\.\s/.test(value) && value.length < 140);
      if (main || sub) return `${main ? "##" : "###"} ${value}`;
      if (value.startsWith("فالإنترنت لا يطلب منك")) return "تختلف متطلبات المؤهلات وبلد الإقامة والتحقق ووسائل الدفع بين المجالات والمنصات. تحقق من الشروط الفعلية قبل اختيار المسار.";
      if (value.startsWith("هذا هو المنجم الذهبي")) return "تختلف نتائج التسويق بالعمولة حسب المنتج والجمهور وشروط البرنامج وجهد التسويق؛ ولا يوجد دخل مضمون أو نموذج يناسب الجميع.";
      if (value.startsWith("نعيش اليوم في عصر أصبحت")) return "يمكن تقديم المعرفة المنظمة في صورة منتجات تعليمية مفيدة، لكن قيمتها تتوقف على جودة المحتوى وحاجة الجمهور إليه.";
      if (value.startsWith("مما يمنحك تدفقات نقدية مستمرة")) return "تحتاج الأصول الرقمية إلى تسويق وتحديث ودعم، وقد لا تحقق مبيعات منتظمة أو تغطي تكلفة إنتاجها.";
      return line;
    }).join("\n").trim();
    if (!body.includes("ملاحظة تطبيقية: تحقق من شروط الأهلية")) body += "\n\nملاحظة تطبيقية: تحقق من شروط الأهلية ووسائل الدفع والقوانين ذات الصلة في مكان إقامتك. الأرقام والأمثلة التعليمية ليست وعداً بعائد، والتوجيهات التنظيمية العامة لا تغني عن مختص عند الحاجة إلى قرار قانوني أو مالي خاص بحالتك.";
  }
  const additions = pairs[id].filter(([target]) => !body.includes(`/article.html?id=${target}`));
  if (additions.length) body += "\n\n## خطوة تالية مرتبطة بهذا الدليل\n" + additions.map(([target, label]) => `للتطبيق العملي، راجع ${link(target, label)}.`).join("\n\n");
  if (["6Wu5fa9jVNNdGAfRPElv", "8gihgExXTOl1Vc1K71zg", "Uxst4wOn5uUnnY7em2bI", "uTkuyC1qzjlReChHcKiU"].includes(id) && !body.includes(`${ORIGIN}/services.html`)) {
    body += `\n\nيمكنك استكشاف [الخدمات المنشورة](${ORIGIN}/services.html) لمعرفة نطاق العروض المتاحة، ومراجعة [سياسات المنصة](${ORIGIN}/legal.html) قبل بدء التعامل.`;
  }
  return { ...patch, body };
}
async function readArticle(id) {
  const get = async name => { const response = await fetch(`https://firestore.googleapis.com/v1/${ROOT}/${name}`, { signal: AbortSignal.timeout(30000) }); if (response.status === 404) return null; if (!response.ok) throw new Error(`Read failed: ${name}: ${response.status}`); return response.json(); };
  const article = await get(`articles/${id}`);
  const metadata = plain(article?.fields);
  if (metadata.status !== "published") throw new Error(`Article no longer published: ${id}`);
  const bodyDoc = await get(`articleBodies/${id}`);
  const body = plain(bodyDoc?.fields).body ?? metadata.body;
  if (typeof body !== "string" || !body.trim()) throw new Error(`Missing source body: ${id}`);
  return { id, metadata, body, articleUpdateTime: article.updateTime, bodyUpdateTime: bodyDoc?.updateTime };
}
function expected(source) {
  return hash(JSON.stringify([source.metadata.title, source.metadata.excerpt, source.metadata.seoTitle, source.metadata.seoDescription, source.metadata.contentVersion, source.body]));
}
async function preview() {
  const articles = [];
  for (const id of Object.keys(pairs)) {
    const source = await readArticle(id);
    articles.push({ id, expected: expected(source), before: source, after: revise(id, source.metadata, source.body) });
  }
  const directory = path.resolve(__dirname, "../.article-seo-preview");
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, `revisions-${Date.now()}.json`);
  fs.writeFileSync(destination, JSON.stringify({ project: PROJECT, createdAt: new Date().toISOString(), articles }, null, 2));
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>مراجعة تحسين المقالات</title><style>body{font:16px/1.9 Tahoma;margin:30px auto;max-width:1000px;padding:20px}section{border-top:1px solid #ddd;padding:25px 0}pre{white-space:pre-wrap;font:inherit}summary{cursor:pointer;color:#5141ad}</style><h1>تعديلات مقترحة — لم تُنشر</h1><p>روابط المقالات وتواريخ النشر والكتّاب والصور والإحصائيات محفوظة. المعلومات السابقة مدرجة للمراجعة والتراجع. الفحوص الآلية لا تعتمد وحدها الادعاءات القانونية أو المالية في المحتوى القديم.</p>${articles.map(a => `<section><h2>${escape(a.after.title || a.before.metadata.title)}</h2><a href="${ORIGIN}/article.html?id=${a.id}">المقال الحالي</a><details><summary>النص السابق</summary><pre>${escape(a.before.body)}</pre></details><h3>النص المقترح</h3><pre>${escape(a.after.body)}</pre></section>`).join("")}</html>`;
  fs.writeFileSync(path.join(directory, "review.html"), html);
  const checks = path.join(directory, "checks");
  fs.mkdirSync(checks, { recursive: true });
  for (const article of articles.filter(a => ["6Wu5fa9jVNNdGAfRPElv", "8gihgExXTOl1Vc1K71zg", "Uxst4wOn5uUnnY7em2bI", "uTkuyC1qzjlReChHcKiU"].includes(a.id))) {
    fs.writeFileSync(path.join(checks, `${article.id}.txt`), `# ${article.after.title || article.before.metadata.title}\n\ndescription: ${article.before.metadata.seoDescription || article.after.excerpt || article.before.metadata.excerpt}\n\nUpdated: ${new Date().toISOString().slice(0, 10)} (staged, not published)\n\n![${article.before.metadata.coverAlt || article.before.metadata.title}](${article.before.metadata.coverUrl})\n\n${article.after.body}`);
  }
  console.log(JSON.stringify({ mode: "preview-only", articles: articles.length, manifest: destination, preview: path.join(directory, "review.html") }));
}
async function apply(file) {
  const plan = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
  if (plan.project !== PROJECT || plan.articles.length !== Object.keys(pairs).length || new Set(plan.articles.map(a => a.id)).size !== plan.articles.length) throw new Error("Unexpected revision manifest");
  const lib = process.env.FIREBASE_TOOLS_LIB || path.resolve(__dirname, "../../firebase-cli/node_modules/firebase-tools/lib");
  const auth = require(path.join(lib, "auth"));
  auth.setActiveAccount({}, auth.getGlobalDefaultAccount());
  const { Client } = require(path.join(lib, "apiv2"));
  const client = new Client({ urlPrefix: "https://firestore.googleapis.com", apiVersion: "v1", auth: true });
  const operationId = hash(JSON.stringify(plan));
  const marker = `${ROOT}/systemEvents/article_seo_${operationId}`;
  const previous = await client.get(marker, { resolveOnHTTPError: true });
  if (previous.status === 200) return console.log("Revision batch already applied; no writes");
  if (previous.status !== 404) throw new Error("Cannot verify revision idempotency marker");
  const encode = value => typeof value === "number" ? { integerValue: String(value) } : Array.isArray(value) ? { arrayValue: { values: value.map(encode) } } : { stringValue: value };
  const writes = [];
  for (const revision of plan.articles) {
    if (!pairs[revision.id]) throw new Error("Unexpected article ID");
    const source = await readArticle(revision.id);
    if (expected(source) !== revision.expected) throw new Error(`Article changed after preview: ${revision.id}; regenerate and review`);
    const after = revise(revision.id, source.metadata, source.body);
    if (JSON.stringify(after) !== JSON.stringify(revision.after)) throw new Error("Preview differs from the reviewed transformation");
    const version = Number(source.metadata.contentVersion || 0) + 1;
    const fields = { contentVersion: version, readingMinutes: Math.max(2, Math.ceil(after.body.split(/\s+/).filter(Boolean).length / 180)) };
    if (after.title) { fields.title = after.title; fields.searchTokens = [...new Set([after.title, after.excerpt || source.metadata.excerpt, source.metadata.category, ...(source.metadata.tags || [])].join(" ").toLowerCase().replace(/[^\u0600-\u06ffa-z0-9\s_-]/gi, " ").split(/\s+/).filter(Boolean))].slice(0, 80); }
    if (after.excerpt) fields.excerpt = after.excerpt;
    writes.push({ update: { name: `${ROOT}/articles/${revision.id}`, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, encode(v)])) }, updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { updateTime: source.articleUpdateTime }, updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }] });
    writes.push({ update: { name: `${ROOT}/articleBodies/${revision.id}`, fields: { body: encode(after.body), version: encode(version) } }, updateMask: { fieldPaths: ["body", "version"] }, currentDocument: source.bodyUpdateTime ? { updateTime: source.bodyUpdateTime } : { exists: false }, updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }] });
    writes.push({ update: { name: `${ROOT}/articles/${revision.id}/revisions/seo_${operationId.slice(0, 24)}`, fields: { body: encode(source.body), title: encode(source.metadata.title), source: encode("seo_20261205_before_update"), status: encode("published") } }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }] });
  }
  writes.push({ update: { name: marker, fields: { type: encode("article_seo_revision"), articleIds: encode(plan.articles.map(a => a.id)) } }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }] });
  await client.post(`${ROOT}:commit`, { body: { writes } });
  console.log(`Applied ${plan.articles.length} reviewed revisions atomically; original bodies backed up in revisions`);
}
if (require.main === module) {
  const args = process.argv.slice(2);
  const job = args.length === 0 ? preview() : args.length === 2 && args[0] === "--apply" ? apply(args[1]) : Promise.reject(new Error("Usage: node scripts/article-seo-revisions.cjs [--apply reviewed-manifest.json]"));
  job.catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { revise, expected, hash, pairs };
