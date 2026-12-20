# AI Project Assistant

React ve FastAPI ile geliştirilen yerel proje yönetimi prototipi. SQLite görevleri, günlük bildirimleri, engel takip kayıtlarını ve ekip yanıtlarını saklar.

## Kurulum ve çalıştırma

Proje klasörünü VS Code'da açın. Windows PowerShell'de iki terminal kullanın. İlk kurulumda Python ve Node.js yüklü olmalıdır.

Backend terminali (proje kökünden):

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install fastapi uvicorn langgraph==1.2.25 groq==1.7.0 pypdf==7.4.2 python-docx==1.2.0
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

İlk kurulumda boş veritabanına örnek ekip ve görev eklemek için backend klasöründe `.\.venv\Scripts\python.exe seed.py` komutunu çalıştırabilirsiniz. API belgeleri [Swagger UI](http://127.0.0.1:8000/docs) adresindedir.

Frontend terminali (proje kökünden):

```powershell
cd frontend
npm ci
npm run dev
```

[Uygulamayı açın](http://localhost:5173/). Sunucuları durdurmak için iki terminalde de **Ctrl + C** kullanın. Yerel veri dosyası `backend/project.db` konumundadır.

## Profil seçimi

Açılışta yönetici veya ekip üyesi seçin. E-posta ve parola gerekmez. Seçim aynı sekmede yenileme sırasında korunur. **Profil değiştir** ile seçim ekranına dönün. Bu bir demo profilidir. API kimlik doğrulaması yapmaz. Başka bir profili seçebilen veya API çağrısını değiştirebilen biri o profilin verilerine erişebilir.

- Yönetici Dashboard, Sprints, Tasks, Documentation, Follow-up ve AI Agent bölümlerini görür. Daily Updates yalnızca üye menüsündedir. Yönetici Dashboard üzerinden son üç ekip güncellemesini okuyabilir. Birebir mesajlar **Follow-up** içindedir.
- Üyenin **My tasks** alanında yalnızca kendisine atanan işler bulunur. Durumunu değiştirebilir. **Daily Updates** kendi güncellemelerini, açık risklerini ve kendisinin veya kendisine bağlı bir işin yanıt beklediği soruları gösterir.
- **Follow-up** bölümünde yöneticiye veya ekip arkadaşına yazabilirsiniz. Mesajlar SQLite'a kaydedilir ve 10 saniyede bir yenilenir. Konuşmayı açınca görünen mesajlar okundu olarak işaretlenir. Açık konuşmaya gelen yeni mesajlar için **Mark as read** kullanın.
- Üyeler için ajan 30 saniyede bir açık konuları yeniler. Yeni riskler, yanıt bekleyen sorular ve kontrol günü gelen işler için uygulama içinde uyarı görünür. **Review** ile yanıt verin. On Track bildirimi veya görevin tamamlanması etkin uyarıyı kaldırır.

Kontrol için Elif ile girin, görev ve güncelleme listelerinin bu kişiye ait olduğunu doğrulayın. **Follow-up** üzerinden yöneticiye yazın. Başka bir üyenin mesajı görmediğini ve yöneticinin **Follow-up** bölümünden yanıt verebildiğini kontrol edin. İzole testler için backend klasöründe `.\.venv\Scripts\python.exe -m unittest test_profiles` çalıştırın.

## Görev atama bildirimleri

Yönetici **Tasks** bölümünden görev eklediğinde veya **Sprints** bölümünde yeni görevleri yayımladığında AI Agent ilgili üyenin **Follow-up** kutusuna görev kartı ekler. Kart görev adını, varsa sprinti ve teslim tarihini gösterir. Görevde tarih yoksa sprintin son günü gösterilir. Mevcut bir görevi sprintler arasında taşımak yeni atama bildirimi oluşturmaz.

**Görevi kabul et** seçimi To Do görevini In Progress yapar. **Bir sorun bildir** ile üye açıklamasını yöneticiye iletir. Her iki yanıt da yöneticinin **Follow-up** bölümünde görünür. Sorun bildirimi görev durumunu değiştirmez. Günlük engel takibi için Daily Updates üzerinden Blocked bildirimi kullanılabilir. **Okundu işaretle** yanıt yerine geçmez. Yanıtsız, tamamlanmamış görevlerde ertesi günden itibaren günde bir kez aynı kart yeniden okunmadı olarak gösterilir. Sunucu açılışta ve 15 dakikada bir kontrol eder. Mesajlar 10 saniyede bir yenilenir.

Kontrol için yeni bir görev atayın, ilgili üyenin Follow-up ekranında kartı doğrulayın ve kabul edin. Yöneticinin Follow-up ekranında kabul bildirimini kontrol edin. İkinci bir görevde sorun açıklamasını ve bildirimlerin yalnızca ilgili profillerde göründüğünü doğrulayın.

## Yönetici panosu

**Dashboard** ekranında AI Agent açık engelleri, riskleri ve yöneticiye iletilen engelleri sayar. Önce yönetici desteği gereken bir işi, ardından varsa bir engeli veya riski öne çıkarır. **Analyze blockers** düğmesi ile ayrıntıları açıp sayıları karşılaştırabilirsiniz. Görev listesini ve durum düzenleme seçeneklerini **Tasks** bölümünde bulabilirsiniz.

## Engel karar akışı

1. Üye **Daily Updates** ekranında görevini **Blocked** olarak bildirir.
2. Üye kendi profilinde aynı ekranı açınca **Blocker questions** bölümünde ajan sorusu görünür. Ekip kendi çözebiliyorsa üye planı ve kontrol tarihini girer. Yönetici desteği gerekiyorsa ne denediğini ve beklediği yardımı yazar.
3. **AI Agent → Manager summary** yanıt bekleyen, ekipte takip edilen ve yöneticiye iletilen engelleri ayırt eder. Üye destek isterse veya engel açıkken kontrol tarihi geçerse ya da planlanan kontrol tarihi görev teslim tarihini aşarsa kayıt yöneticiye iletilir. Tarih backend’in yerel gününe göre, analiz okunurken değerlendirilir.
4. Ekip daha sonra **On Track** bildirdiğinde engel açık listeden çıkar. Aynı açık engel için yeni bir **Blocked** bildirimi geldiğinde kayıtlı yanıt ve takip bilgileri korunur.

Bu sürümde iletme uygulama içindeki yönetici özetinde görünür. Üye seçimi demo amaçlıdır. Ortak ekip kullanımı için kimlik doğrulama ve rol bazlı erişim ayrıca gerekir. Kararlar kurala dayalıdır.

## Kabul testi

- Bir görevi **Blocked** bildirin. Görev sahibinin soruyu gördüğünü ve yönetici özetinde yanıt beklendiğini kontrol edin.
- **Team can resolve** seçip bir plan ve ileri tarih kaydedin. Sayfayı yenilediğinizde kayıt kalmalı ve özet ekip takibini göstermeli.
- Kontrol tarihini geçmiş bir gün yapıp **Analyze blockers** çalıştırın. Özet, kontrol tarihinin geçtiğini göstermeli.
- **Manager support needed** seçip yardım talebini yazın. Özet talebi ve üyenin açıklamasını göstermeli.
- Aynı görev için **On Track** bildirimi girin. Açık engel ve soru listeden çıkmalı.

Her özellik güncellemesinde bu belgeye kullanım değişikliğini ve doğrulama adımlarını ekleyin.

## Uygulama içi proje belgesi

**Documentation** sekmesi görev durumlarını, engel takibini ve günlük bildirimleri bir Scrum günlüğü olarak birleştirir. Kapsam, karar, kilometre taşı, risk ve öğrenilen dersler için **Add a project note** kullanın. Bu notlar SQLite'a kaydedilir. **Refresh document** güncel kayıtlardan belgeyi yeniden oluşturur. **Download Markdown** proje sonunda da kullanılabilecek güncel belgeyi indirir.

### Tarihli arşiv ve kapanış raporları

**Documentation → Daily archive** altında tarihi açarak günlük bildirimleri ve proje notlarını birlikte görün. **Generate a report** bölümünde **Sprint end** için başlangıç ve bitiş tarihini seçin veya tüm kayıtlar için **Project closeout** seçin. Yönetici özetini, etiketli kararları, riskleri ve sonraki adımları önizleyin. **Download report** seçilen raporu ayrı bir Markdown dosyası olarak indirir. Geçmiş sprint raporu, kapanış gününe kadar kaydedilen günlük bildirimleri esas alır. Görev panosunun geçmiş durumlarını çıkarmaz.

### Görev bağımlılıkları

**Tasks → Task dependency** altında bir görevin beklediği işi seçin. Her görev için tek doğrudan bağımlılık kaydedilebilir ve döngü oluşturan bağlantılar reddedilir. Görev **Blocked** olarak bildirildiğinde ilgili bağımlılığın sahibi, kendi profilindeki **Daily Updates** ekranından soruyu yanıtlayabilir. Yanıt, tahmini tamamlanma tarihi ve destek talebi **AI Agent → Manager summary** ekranına yansır. Tahmini tarih geçmişse veya engellenen görevin kayıtlı teslim tarihini aşıyorsa, analiz yeniden çalıştığında konu yöneticiye iletilir. İletim uygulama içindedir.

### Sprint planlama

**Sprints** sekmesinde ad, hedef ve tarihlerle sprint oluşturun. **Assign an existing task or move to backlog** ile mevcut bir görevi sprintle ilişkilendirin veya Backlog'a taşıyın. Bir görevin aynı anda bir sprinti olabilir. Görev bağımlılıkları **Tasks** ekranından düzenlenir ve sprint planında görünür.

Günlük bildirimler kayıt anındaki sprinti korur. Eski bildirimler geriye dönük atanmaz. **Documentation → Sprint end** bölümünde kayıtlı sprinti seçerseniz yalnızca o sprintte kaydedilmiş bildirimler rapora girer. Proje notları tarihe göre eklenir ve sprintlere özel değildir. Sürmekte olan sprintin raporu bugüne kadarki kayıtları kapsar.

### Plan belgesinden günlük sprint takibi

1. Yönetici **Sprints → + Create sprint** ile tarih aralığı tanımlar. **Assign tasks to sprint** bölümünde aktif veya gelecek sprinti seçer. Metin yazabilir veya en fazla 5 MB boyutunda metin içeren PDF (en fazla 60 sayfa), DOCX, UTF-8 TXT veya Markdown belgesi ekleyebilir. Metin sınırı 40.000 karakterdir. Taranmış sayfalar için önce OCR gerekir. Kaynak dosya saklanmaz. Yayımlanan metin, kararlar ve görevler yerel SQLite veritabanına kaydedilir.
2. Yerel çözümleme için görev başına bir satır kullanın. Üye adı veya departman yazın. Dikey çizgiden sonra kontrol maddelerini virgülle ayırın. Örnek plan aşağıdadır.

```text
Karar: Mobil giriş ekranı öncelikli.
Elif: Giriş ekranı | Form tasarımı, hata mesajları, mobil test
Mert: Giriş API | İstek doğrulama, hata yanıtları, birim testleri
```

3. **Preview assignments** ile görevleri kontrol edin. Yerel kurallar serbest metni eksik veya yanlış ayırabilir. Karar ve atanmamış notlardan görev ekleyebilir, sorumluyu ve kontrol maddelerini düzenleyebilirsiniz. İsteğe bağlı **Use Groq** seçeneği için backend ortamında GROQ_API_KEY gerekir. Bu seçenek plan metni ile ekip kimliklerini, adlarını ve departmanlarını GroqCloud'a gönderir. Yalnızca paylaşabileceğiniz metinlerle kullanın.
4. **Publish tasks & start tracking** yeni görevleri sprint bitiş tarihine bağlar. Aynı sprintte aynı plan veya aynı kişiye aynı başlık yeniden yayımlanmaz. Önceden oluşturulan görevler için elle atama korunur. Otomatik kontrol listeleri planla yayımlanan görevler içindir.
5. Sprint günlerinde üye **Daily Updates → Daily sprint check-in → Answer** ile tamamladığı maddeleri işaretler. Önceden bitenleri işaretli bırakır. Yaptıklarını, kalan işi ve varsa engeli bildirir. Tüm maddeler işaretli ve durum On Track ise görev Done olur. Eksikler ertesi gün yeniden sorulur. Blocked için mevcut yardım isteme ve engel takip akışı da çalışır.
6. Yönetici **Dashboard** üzerinde üye bazlı özeti, **AI Agent → Daily sprint briefing** içinde tarihli ayrıntıları görür. Yüzde, bildirilen tamamlanmış madde sayısının aktif plan maddelerine oranıdır. Maddeler eşit ağırlıktadır. Üretim dosyaları doğrulanmaz. Bugünkü fark önceki günlerin son yanıtıyla karşılaştırılır. Yanıtı olmayan görevler ayrıca gösterilir. Rapor yayımlama ve yanıt sırasında, sunucu açılışında ve 15 dakikada bir yerel güne göre kaydedilir. Açık ekran 30 saniyede yenilenir. Sunucunun tüm gün kapalı kaldığı günlere rapor üretilmez. Bildirimler uygulama içindedir.

Kontrol için backend dizininde `.\.venv\Scripts\python.exe -m unittest test_profiles test_sprint_agent` çalıştırın. Geçici veritabanı testleri iki günlük ilerlemeyi, geçmiş raporu, üye filtrelerini, dosya okumayı ve çift yayımlamayı sınar.

### Zamanlanmış takip ve bildirim kutusu

Backend açılışta ve ardından her 15 dakikada bir açık engelleri kontrol eder. Yanıtsız kalan engel sorularını ertesi günden itibaren görev sahibine veya bağımlı görevin sahibine hatırlatır. Kontrol ya da tahmini tamamlanma tarihi geldiğinde ilgili üyeye, yöneticiye iletme koşulu oluştuğunda yöneticiye uygulama içi bildirim ekler. Aynı engel, kişi ve bildirim türü için günde bir kayıt oluşturulur. Kapanan engeller için yeni bildirim üretilmez. Sunucu kapalıyken kontrol durur ve yeniden açılınca açık engeller tekrar değerlendirilir.

**Follow-up** her profilin kendi görev bildirimlerini, birebir mesajlarını ve ajan hatırlatmalarını gösterir. Üyeler **Open blocker questions** ile Daily Updates bölümüne, yönetici **Open AI Agent** ile analiz ekranına gider. Kutudaki bildirimler 30 saniyede bir yenilenir ve okundu olarak işaretlenebilir. Kimlik doğrulaması ve uygulama dışı e-posta ya da mesaj dağıtımı bu prototipte kullanılmaz.

### Dört kişilik ekip kabul testi

Bu senaryo henüz ekip tarafından yürütülmedi. Örnek roller: Project Manager, Elif (frontend), Mert (backend), Zeynep (veri).

| Kim | Adım | Beklenen sonuç |
| --- | --- | --- |
| Yönetici | Sprint oluşturur, frontend ve backend görevlerini sprintle ilişkilendirir, frontend görevini backend görevine bağlar. | Sprint planında görevler, sahipleri ve bağımlılık görünür. |
| Elif | Frontend görevini **Blocked** bildirir ve ekipte takip için kontrol tarihi girer. | AI Agent açık engeli listeler, bağlı görevin sahibine soru görünür. |
| Mert | **Blocker questions** altında açıklama ve tahmini tarih girer. Sonra bir denemede **Manager support needed** seçer. | Yanıt kalıcıdır ve sonraki takip turunda yönetici kutusuna iletilir. |
| Zeynep | Kendi görevini **At Risk** bildirir ve **Daily Updates** ekranına döner. | Kendi riskini görür. İlgisiz engeller görünmez. |
| Yönetici | Bir takip turunu bekler, bildirimi okundu işaretler ve sayfayı yeniler. | Okundu bilgisi kalır. Aynı gün sonraki tur aynı bildirimi çoğaltmaz. |
| Elif | Engellenen görev için **On Track** bildirir. | Görev açık engel listesinden çıkar ve sonraki takip turunda yeni bildirim üretilmez. |
| Yönetici | Sprint sonu raporunu oluşturup indirir. | Seçilen sprintin bildirimleri ve tarih aralığındaki proje notları raporda görünür. |

Ertesi gün hatırlatmasını test etmek için ilk **Blocked** bildiriminin ardından bir sonraki yerel günün takip turunu bekleyin. Testi hızlandırmak için yalnızca geçici test veritabanında geçmiş tarihli örnek kayıtla aynı senaryoyu çalıştırabilirsiniz.

### LangGraph ve GroqCloud ile bağımlılık önerisi

**AI Agent → Manager summary → Suggest dependency with AI** düğmesi seçilen engel ve aday görev başlıklarıyla bir analiz başlatır. LangGraph, modelin önerdiği kimliği proje kayıtlarına göre doğrular. **Approve and show question** onaylanınca bağlantı ve takip sorusu birlikte kaydedilir. Soru, bağımlı görevin sahibinin **Daily Updates → Blocker questions** bölümünde görünür.

Canlı deneme için GroqCloud API anahtarını backend'i başlatan PowerShell oturumunda `GROQ_API_KEY` ortam değişkenine girin. `GROQ_MODEL` isteğe bağlıdır, varsayılan `openai/gpt-oss-120b`. Anahtarı proje dosyalarına koymayın. Model çağrısı düğmeyle yapılır. Anahtar yoksa ya da servis yanıt vermezse yerel kural önerisi gösterilir.

### Açık uyarıları kapatma

Daha yeni bir **On Track** bildirimi veya görevin **Done** yapılması uyarıyı AI Agent ekranından kaldırır. Yönetici bir engeli **Manager summary → Tracking status → Resolved** ile doğrudan kapatabilir. Daha sonra yeni bir **Blocked** bildirimi gelirse engel yeniden görünür. Günlük arşiv ve tüm zamanlar sayacı geçmiş kayıtları korur.
