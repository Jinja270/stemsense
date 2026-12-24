# 12 · Web — Symbol Callers & Dependency Graph

## Key symbols & callers

### `web/src/lib/readingOrder.ts`
- **`normalizeToken`** *(function, L59)* — Called by (2): `web/src/lib/readingOrder.ts:558` (tokenizeForHighlight), `web/src/lib/readingOrder.ts:606` (mapTimingToDisplayWordIndex)
- **`getDisplayText`** *(function, L66)* — Called by (13): `web/src/components/TextbookPageView.tsx:384` (TextbookPageView), `web/src/components/WorkspaceShell.tsx:1398` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:2181` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:2513` (WorkspaceShell.handleDictionaryLookup), `web/src/components/WorkspaceShell.tsx:2533` (WorkspaceShell.handleExportPageMp3), `web/src/components/WorkspaceShell.tsx:3943` (WorkspaceShell) *(+7 more)*
- **`detectBlockRole`** *(function, L96)* — Called by (2): `web/src/components/TextbookPageView.tsx:383` (TextbookPageView), `web/src/lib/readingOrder.ts:147` (getBlockHeadline)
- **`getBlockHeadline`** *(function, L119)* — Called by (18): `web/src/components/DiagramInspectorPanel.tsx:346` (DiagramInspectorPanel), `web/src/components/TextbookPageView.tsx:508` (TextbookPageView), `web/src/components/TextbookPageView.tsx:631` (TextbookPageView), `web/src/components/WorkspaceShell.tsx:1048` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:2174` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:2259` (WorkspaceShell.announceWhereAmI) *(+12 more)*
- **`humanizeLatexForChip`** *(function, L187)* — Called by (8): `web/src/lib/readingOrder.ts:279` (buildEquationDrillDownSteps), `web/src/lib/readingOrder.ts:294` (buildEquationDrillDownSteps), `web/src/lib/readingOrder.ts:296` (buildEquationDrillDownSteps), `web/src/lib/readingOrder.ts:308` (<module>), `web/src/lib/readingOrder.ts:309` (<module>), `web/src/lib/readingOrder.ts:346` (<module>) *(+2 more)*
- **`buildDiagramGraphFacts`** *(function, L237)* — Called by (1): `web/src/components/WorkspaceShell.tsx:5219` (WorkspaceShell)
- **`buildEquationDrillDownSteps`** *(function, L269)* — Called by (1): `web/src/components/WorkspaceShell.tsx:197` (getTourStepsForBlock)
- **`getShortChipLabel`** *(function, L357)* — Called by (5): `web/src/components/DiagramInspectorPanel.tsx:78` (buildDeduplicatedChipLabels), `web/src/components/DiagramInspectorPanel.tsx:443` (DiagramInspectorPanel), `web/src/components/WorkspaceShell.tsx:390` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:4741` (WorkspaceShell), `web/src/lib/readingOrder.ts:383` (buildDeduplicatedChipLabels)
- **`buildDeduplicatedChipLabels`** *(function, L379)* — Called by (1): `web/src/components/DiagramInspectorPanel.tsx:143` (DiagramInspectorPanel)
- **`isDecorativeBlock`** *(function, L407)* — Called by (14): `web/src/components/TextbookPageView.tsx:95` (TextbookPageView), `web/src/components/WorkspaceShell.tsx:384` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:544` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:781` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:1909` (WorkspaceShell.applyNewDocument), `web/src/components/WorkspaceShell.tsx:1981` (WorkspaceShell.scheduleNextPagePrefetch) *(+8 more)*
- **`isInspectableBlock`** *(function, L454)* — Called by (4): `web/src/components/TextbookPageView.tsx:247` (TextbookPageView), `web/src/components/WorkspaceShell.tsx:1037` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1849` (WorkspaceShell.handleSeekBlock), `web/src/components/WorkspaceShell.tsx:1862` (WorkspaceShell.handleSelectBlockFromPage)
- **`isAutoPauseBlock`** *(function, L459)* — Called by (1): `web/src/components/WorkspaceShell.tsx:1041` (WorkspaceShell.playBlock)

### `web/src/lib/studyTools.ts`
- **`writeJson`** *(function, L65)* — Called by (4): `web/src/lib/studyTools.ts:92` (savePronunciationMap), `web/src/lib/studyTools.ts:101` (saveBookmarks), `web/src/lib/studyTools.ts:115` (saveReadingPosition), `web/src/lib/studyTools.ts:126` (upsertBookShelfEntry)
- **`triggerDownload`** *(function, L74)* — Called by (4): `web/src/lib/studyPackExport.ts:178` (downloadTactileDiagramSvg), `web/src/lib/studyPackExport.ts:284` (downloadOfflineStudyPackHtml), `web/src/lib/studyTools.ts:279` (downloadBrailleBrf), `web/src/lib/studyTools.ts:305` (downloadTeacherReviewTicket)
- **`loadPronunciationMap`** *(function, L87)* — Called by (3): `web/src/components/WorkspaceShell.tsx:635` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:2551` (WorkspaceShell.handleExportPageMp3), `web/src/lib/ttsClient.ts:254` (synthesizeSpeech)
- **`savePronunciationMap`** *(function, L91)* — Called by (1): `web/src/components/WorkspaceShell.tsx:5432` (WorkspaceShell)
- **`loadBookmarks`** *(function, L96)* — Called by (1): `web/src/components/WorkspaceShell.tsx:634` (WorkspaceShell)
- **`saveBookmarks`** *(function, L100)* — Called by (2): `web/src/components/WorkspaceShell.tsx:2453` (WorkspaceShell.handleQuickBookmark), `web/src/components/WorkspaceShell.tsx:5412` (WorkspaceShell)
- **`saveReadingPosition`** *(function, L112)* — Called by (1): `web/src/components/WorkspaceShell.tsx:645` (WorkspaceShell)
- **`loadBookShelf`** *(function, L119)* — Called by (2): `web/src/components/WorkspaceShell.tsx:636` (WorkspaceShell), `web/src/lib/studyTools.ts:124` (upsertBookShelfEntry)
- **`upsertBookShelfEntry`** *(function, L123)* — Called by (1): `web/src/components/WorkspaceShell.tsx:652` (WorkspaceShell)
- **`loadAccessibleFont`** *(function, L131)* — Called by (1): `web/src/components/WorkspaceShell.tsx:630` (WorkspaceShell)
- **`applyAccessibleFont`** *(function, L138)* — Called by (4): `web/src/components/WorkspaceShell.tsx:632` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:701` (WorkspaceShell.applyVisionProfile), `web/src/components/WorkspaceShell.tsx:2309` (WorkspaceShell.handlePreferencesPulled), `web/src/components/WorkspaceShell.tsx:5405` (WorkspaceShell)
- **`textToUnicodeBraille`** *(function, L178)* — Called by (1): `web/src/lib/studyTools.ts:258` (buildPageBraillePreview)

### `web/src/lib/parityClient.ts`
- **`getSavedAuthToken`** *(function, L80)* — Called by (2): `web/src/lib/parityClient.ts:92` (authHeaders), `web/src/lib/parityClient.ts:230` (authMe)
- **`setSavedAuthToken`** *(function, L85)* — Called by (4): `web/src/lib/parityClient.ts:210` (authRegister), `web/src/lib/parityClient.ts:225` (authLogin), `web/src/lib/parityClient.ts:233` (authMe), `web/src/lib/parityClient.ts:242` (authLogout)
- **`authHeaders`** *(function, L91)* — Called by (8): `web/src/lib/parityClient.ts:231` (authMe), `web/src/lib/parityClient.ts:241` (authLogout), `web/src/lib/parityClient.ts:248` (syncPreferencesUp), `web/src/lib/parityClient.ts:255` (syncPreferencesDown), `web/src/lib/parityClient.ts:263` (listUserAnnotations), `web/src/lib/parityClient.ts:281` (createUserAnnotation) *(+2 more)*
- **`convertMathAccessible`** *(function, L99)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:215` (ParitySuiteModal.handleConvertMath)
- **`fetchBrailleDisplayStatus`** *(function, L113)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:316` (ParitySuiteModal.refreshBraille)
- **`sendBrailleDisplay`** *(function, L119)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:317` (ParitySuiteModal.refreshBraille)
- **`downloadBrfFile`** *(function, L134)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:611` (ParitySuiteModal)
- **`generateBanaTactileSvg`** *(function, L150)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:663` (ParitySuiteModal)
- **`importMultiFormatFile`** *(function, L174)* — Called by (2): `web/src/components/LibraryHub.tsx:397` (LibraryHub.handleFilePick), `web/src/components/ParitySuiteModal.tsx:731` (ParitySuiteModal)
- **`importWebUrl`** *(function, L186)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:765` (ParitySuiteModal)
- **`authRegister`** *(function, L199)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:929` (ParitySuiteModal)
- **`authLogin`** *(function, L214)* — Called by (1): `web/src/components/ParitySuiteModal.tsx:930` (ParitySuiteModal)

### `web/src/lib/visionProfiles.ts`
- **`loadVisionSettings`** *(function, L168)* — Called by (1): `web/src/components/WorkspaceShell.tsx:624` (WorkspaceShell)
- **`saveVisionSettings`** *(function, L183)* — Called by (3): `web/src/components/WorkspaceShell.tsx:676` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:690` (WorkspaceShell.applyVisionProfile), `web/src/components/WorkspaceShell.tsx:722` (WorkspaceShell.updateVisionSetting)
- **`applyVisionSettingsToDom`** *(function, L192)* — Called by (4): `web/src/components/WorkspaceShell.tsx:628` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:675` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:689` (WorkspaceShell.applyVisionProfile), `web/src/components/WorkspaceShell.tsx:721` (WorkspaceShell.updateVisionSetting)

### `web/src/lib/audioCues.ts`
- **`setEarconsEnabled`** *(function, L19)* — Called by (1): `web/src/components/WorkspaceShell.tsx:2895` (WorkspaceShell.handleToggleEarcons)
- **`getAudioContext`** *(function, L27)* — Called by (3): `web/src/lib/audioCues.ts:81` (playEarcon), `web/src/lib/audioCues.ts:143` (sonifyBlock), `web/src/lib/audioCues.ts:289` (playTourStepSpatialCue)
- **`playTone`** *(function, L42)* — Called by (32): `web/src/lib/audioCues.ts:87` (playEarcon), `web/src/lib/audioCues.ts:88` (playEarcon), `web/src/lib/audioCues.ts:91` (playEarcon), `web/src/lib/audioCues.ts:92` (playEarcon), `web/src/lib/audioCues.ts:93` (playEarcon), `web/src/lib/audioCues.ts:96` (playEarcon) *(+26 more)*
- **`playEarcon`** *(function, L79)* — Called by (13): `web/src/components/StudyDialogs.tsx:272` (AskPageDialog), `web/src/components/StudyDialogs.tsx:368` (AskPageDialog.toggleRecording), `web/src/components/StudyDialogs.tsx:489` (AskPageDialog.toggleRecording), `web/src/components/StudyDialogs.tsx:861` (QuizDialog), `web/src/components/StudyDialogs.tsx:941` (QuizDialog.pickOption), `web/src/components/StudyDialogs.tsx:944` (QuizDialog.pickOption) *(+7 more)*
- **`sonifyBlock`** *(function, L142)* — Called by (2): `web/src/components/WorkspaceShell.tsx:2930` (WorkspaceShell.handleSonifyActive), `web/src/components/WorkspaceShell.tsx:4996` (WorkspaceShell)
- **`playTourStepSpatialCue`** *(function, L282)* — Called by (1): `web/src/components/WorkspaceShell.tsx:1447` (WorkspaceShell.playTourStep)

### `web/src/lib/ttsClient.ts`
- **`normalizeStudyLang`** *(function, L12)* — Called by (2): `web/src/lib/ttsClient.ts:131` (getDefaultVoice), `web/src/lib/ttsClient.ts:143` (normalizeVoiceEntry)
- **`getDefaultVoice`** *(function, L130)* — Called by (8): `web/src/components/WorkspaceShell.tsx:295` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:596` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:1890` (WorkspaceShell.handleLanguageChange), `web/src/components/WorkspaceShell.tsx:2818` (WorkspaceShell.handleSampleSelect), `web/src/components/WorkspaceShell.tsx:4024` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:5136` (WorkspaceShell) *(+2 more)*
- **`fetchTtsVoices`** *(function, L158)* — Called by (1): `web/src/components/WorkspaceShell.tsx:592` (WorkspaceShell)
- **`makeCacheKey`** *(function, L202)* — Called by (3): `web/src/lib/ttsClient.ts:256` (synthesizeSpeech), `web/src/lib/ttsClient.ts:257` (synthesizeSpeech), `web/src/lib/tutorClient.ts:114` (fetchTutorNarration)
- **`abortError`** *(function, L212)* — Called by (2): `web/src/lib/ttsClient.ts:264` (synthesizeSpeech), `web/src/lib/ttsClient.ts:368` (synthesizeSpeech.onAbort)
- **`getCachedTts`** *(function, L218)* — Called by (1): `web/src/lib/ttsClient.ts:259` (synthesizeSpeech)
- **`setCachedTts`** *(function, L227)* — Called by (1): `web/src/lib/ttsClient.ts:326` (synthesizeSpeech)
- **`isTimeoutError`** *(function, L237)* — Called by (1): `web/src/lib/ttsClient.ts:577` (UnifiedSpeechController.play)
- **`clearTtsClientCache`** *(function, L241)* — Called by (2): `web/src/components/StudyToolsModal.tsx:223` (StudyToolsModal.handleAddPron), `web/src/components/StudyToolsModal.tsx:237` (StudyToolsModal.handleRemovePron)
- **`synthesizeSpeech`** *(function, L245)* — Called by (14): `web/src/components/WorkspaceShell.tsx:813` (WorkspaceShell.runWorker), `web/src/components/WorkspaceShell.tsx:1097` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1103` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1123` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1182` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1198` (WorkspaceShell.playBlock) *(+8 more)*
- **`buildFallbackWords`** *(function, L406)* — Called by (1): `web/src/lib/ttsClient.ts:756` (UnifiedSpeechController)
- **`UnifiedSpeechController`** *(class, L427)* — Called by (1): `web/src/components/WorkspaceShell.tsx:510` (WorkspaceShell)

### `web/src/components/CommandPalette.tsx`
- **`getFocusableElements`** *(function, L24)* — Called by (4): `web/src/components/CommandPalette.tsx:44` (trapTabKey), `web/src/components/ParitySuiteModal.tsx:92` (trapTabKey), `web/src/components/StudyDialogs.tsx:65` (trapTabKey), `web/src/components/StudyToolsModal.tsx:74` (trapTabKey)
- **`trapTabKey`** *(function, L42)* — Called by (6): `web/src/components/CommandPalette.tsx:167` (CommandPalette), `web/src/components/ParitySuiteModal.tsx:403` (ParitySuiteModal), `web/src/components/StudyDialogs.tsx:531` (AskPageDialog), `web/src/components/StudyDialogs.tsx:986` (QuizDialog), `web/src/components/StudyDialogs.tsx:1225` (JumpPageDialog), `web/src/components/StudyToolsModal.tsx:359` (StudyToolsModal)

### `web/src/components/DiagramInspectorPanel.tsx`
- **`parseClockAnchor`** *(function, L53)* — Called by (1): `web/src/components/DiagramInspectorPanel.tsx:587` (DiagramInspectorPanel)
- **`buildDeduplicatedChipLabels`** *(function, L74)* — Called by (1): `web/src/components/DiagramInspectorPanel.tsx:143` (DiagramInspectorPanel)

### `web/src/components/LibraryHub.tsx`
- **`extractDocStem`** *(function, L52)* — Called by (3): `web/src/components/LibraryHub.tsx:65` (formatDisplayDocTitle), `web/src/components/LibraryHub.tsx:135` (LibraryHub), `web/src/components/LibraryHub.tsx:158` (LibraryHub)
- **`formatDisplayDocTitle`** *(function, L62)* — Called by (2): `web/src/components/LibraryHub.tsx:134` (LibraryHub), `web/src/components/LibraryHub.tsx:164` (LibraryHub)

### `web/src/components/ParitySuiteModal.tsx`
- **`getFocusableElements`** *(function, L72)* — Called by (4): `web/src/components/CommandPalette.tsx:44` (trapTabKey), `web/src/components/ParitySuiteModal.tsx:92` (trapTabKey), `web/src/components/StudyDialogs.tsx:65` (trapTabKey), `web/src/components/StudyToolsModal.tsx:74` (trapTabKey)
- **`trapTabKey`** *(function, L90)* — Called by (6): `web/src/components/CommandPalette.tsx:167` (CommandPalette), `web/src/components/ParitySuiteModal.tsx:403` (ParitySuiteModal), `web/src/components/StudyDialogs.tsx:531` (AskPageDialog), `web/src/components/StudyDialogs.tsx:986` (QuizDialog), `web/src/components/StudyDialogs.tsx:1225` (JumpPageDialog), `web/src/components/StudyToolsModal.tsx:359` (StudyToolsModal)

### `web/src/components/ReadingMagnifier.tsx`
- **`getRenderedImageBox`** *(function, L31)* — Called by (1): `web/src/components/ReadingMagnifier.tsx:335` (ReadingMagnifier.flush)
- **`getVerticalScrollParent`** *(function, L68)* — Called by (1): `web/src/components/ReadingMagnifier.tsx:96` (ensureWordVisibleForLens)
- **`ensureWordVisibleForLens`** *(function, L84)* — Called by (1): `web/src/components/ReadingMagnifier.tsx:268` (ReadingMagnifier.positionOverActiveText)
- **`getSafeBounds`** *(function, L144)* — Called by (1): `web/src/components/ReadingMagnifier.tsx:214` (ReadingMagnifier.parkToSide)

### `web/src/components/StudyDialogs.tsx`
- **`getFocusableElements`** *(function, L45)* — Called by (4): `web/src/components/CommandPalette.tsx:44` (trapTabKey), `web/src/components/ParitySuiteModal.tsx:92` (trapTabKey), `web/src/components/StudyDialogs.tsx:65` (trapTabKey), `web/src/components/StudyToolsModal.tsx:74` (trapTabKey)
- **`trapTabKey`** *(function, L63)* — Called by (6): `web/src/components/CommandPalette.tsx:167` (CommandPalette), `web/src/components/ParitySuiteModal.tsx:403` (ParitySuiteModal), `web/src/components/StudyDialogs.tsx:531` (AskPageDialog), `web/src/components/StudyDialogs.tsx:986` (QuizDialog), `web/src/components/StudyDialogs.tsx:1225` (JumpPageDialog), `web/src/components/StudyToolsModal.tsx:359` (StudyToolsModal)
- **`getQuizOptionIndex`** *(function, L88)* — Called by (1): `web/src/components/StudyDialogs.tsx:1001` (QuizDialog)
- **`toFriendlyDialogError`** *(function, L112)* — Called by (6): `web/src/components/StudyDialogs.tsx:319` (AskPageDialog.submitQuestion), `web/src/components/StudyDialogs.tsx:343` (AskPageDialog.submitQuestion), `web/src/components/StudyDialogs.tsx:446` (AskPageDialog.toggleRecording), `web/src/components/StudyDialogs.tsx:472` (AskPageDialog.toggleRecording), `web/src/components/StudyDialogs.tsx:872` (QuizDialog), `web/src/components/StudyDialogs.tsx:907` (QuizDialog)
- **`pickSupportedAudioMime`** *(function, L142)* — Called by (1): `web/src/components/StudyDialogs.tsx:390` (AskPageDialog.toggleRecording)
- **`formatQuizQuestionSpeech`** *(function, L789)* — Called by (5): `web/src/components/StudyDialogs.tsx:889` (QuizDialog), `web/src/components/StudyDialogs.tsx:896` (QuizDialog), `web/src/components/StudyDialogs.tsx:930` (QuizDialog.repeatCurrentQuestion), `web/src/components/StudyDialogs.tsx:957` (QuizDialog.advance), `web/src/components/StudyDialogs.tsx:963` (QuizDialog.advance)
- **`formatQuizFeedbackCorrect`** *(function, L802)* — Called by (3): `web/src/components/StudyDialogs.tsx:893` (QuizDialog), `web/src/components/StudyDialogs.tsx:942` (QuizDialog.pickOption), `web/src/components/StudyDialogs.tsx:960` (QuizDialog.advance)
- **`formatQuizFeedbackWrong`** *(function, L809)* — Called by (3): `web/src/components/StudyDialogs.tsx:894` (QuizDialog), `web/src/components/StudyDialogs.tsx:945` (QuizDialog.pickOption), `web/src/components/StudyDialogs.tsx:961` (QuizDialog.advance)
- **`formatQuizScoreSummary`** *(function, L816)* — Called by (1): `web/src/components/StudyDialogs.tsx:955` (QuizDialog.advance)

### `web/src/components/StudyToolsModal.tsx`
- **`getFocusableElements`** *(function, L54)* — Called by (4): `web/src/components/CommandPalette.tsx:44` (trapTabKey), `web/src/components/ParitySuiteModal.tsx:92` (trapTabKey), `web/src/components/StudyDialogs.tsx:65` (trapTabKey), `web/src/components/StudyToolsModal.tsx:74` (trapTabKey)
- **`trapTabKey`** *(function, L72)* — Called by (6): `web/src/components/CommandPalette.tsx:167` (CommandPalette), `web/src/components/ParitySuiteModal.tsx:403` (ParitySuiteModal), `web/src/components/StudyDialogs.tsx:531` (AskPageDialog), `web/src/components/StudyDialogs.tsx:986` (QuizDialog), `web/src/components/StudyDialogs.tsx:1225` (JumpPageDialog), `web/src/components/StudyToolsModal.tsx:359` (StudyToolsModal)

### `web/src/components/TextbookPageView.tsx`
- **`getFallbackLang`** *(function, L52)* — Called by (3): `web/src/components/TextbookPageView.tsx:387` (TextbookPageView), `web/src/components/TextbookPageView.tsx:513` (TextbookPageView), `web/src/components/TextbookPageView.tsx:821` (TextbookPageView)
- **`shouldIgnoreBlockKeyEvent`** *(function, L62)* — Called by (1): `web/src/components/TextbookPageView.tsx:129` (TextbookPageView)

### `web/src/components/WorkspaceShell.tsx`
- **`setBoundedMap`** *(function, L127)* — Called by (9): `web/src/components/WorkspaceShell.tsx:574` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:752` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:1388` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1979` (WorkspaceShell.scheduleNextPagePrefetch), `web/src/components/WorkspaceShell.tsx:1991` (WorkspaceShell.scheduleNextPagePrefetch), `web/src/components/WorkspaceShell.tsx:2140` (WorkspaceShell) *(+3 more)*
- **`buildPageEndMessage`** *(function, L139)* — Called by (4): `web/src/components/WorkspaceShell.tsx:958` (WorkspaceShell.triggerPageComplete), `web/src/components/WorkspaceShell.tsx:1181` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:2192` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:3995` (WorkspaceShell.reannouncePostDialogState)
- **`buildTourEndMessage`** *(function, L154)* — Called by (3): `web/src/components/WorkspaceShell.tsx:1455` (WorkspaceShell.playTourStep), `web/src/components/WorkspaceShell.tsx:2112` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:3997` (WorkspaceShell.reannouncePostDialogState)
- **`buildFallbackStatusMessage`** *(function, L160)* — Called by (7): `web/src/components/WorkspaceShell.tsx:981` (WorkspaceShell.triggerPageComplete), `web/src/components/WorkspaceShell.tsx:1239` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1344` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1495` (WorkspaceShell.playTourStep), `web/src/components/WorkspaceShell.tsx:1550` (WorkspaceShell.playTourStep), `web/src/components/WorkspaceShell.tsx:1673` (WorkspaceShell.handleSpeakRawRow) *(+1 more)*
- **`friendlyErrorText`** *(function, L166)* — Called by (6): `web/src/components/WorkspaceShell.tsx:1306` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1580` (WorkspaceShell.playTourStep), `web/src/components/WorkspaceShell.tsx:1933` (WorkspaceShell.parseErrorResponse), `web/src/components/WorkspaceShell.tsx:2664` (WorkspaceShell.loadBookPage), `web/src/components/WorkspaceShell.tsx:2748` (WorkspaceShell.handleFileUpload), `web/src/components/WorkspaceShell.tsx:2828` (WorkspaceShell.handleSampleSelect)
- **`getTourStepsForBlock`** *(function, L187)* — Called by (9): `web/src/components/WorkspaceShell.tsx:797` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:1083` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1283` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1410` (WorkspaceShell.playTourStep), `web/src/components/WorkspaceShell.tsx:1770` (WorkspaceShell.handleNextBlock), `web/src/components/WorkspaceShell.tsx:2184` (WorkspaceShell) *(+3 more)*
- **`getNumberKeyDigit`** *(function, L244)* — Called by (1): `web/src/components/WorkspaceShell.tsx:3785` (WorkspaceShell.onKeyDown)

### `web/src/lib/sampleData.ts`
- **`fetchDemoDocument`** *(function, L320)* — Called by (1): `web/src/components/WorkspaceShell.tsx:537` (WorkspaceShell)

### `web/src/lib/studyPackExport.ts`
- **`escapeHtml`** *(function, L15)* — Called by (15): `web/src/lib/studyPackExport.ts:69` (buildInlineTactileSvg), `web/src/lib/studyPackExport.ts:70` (buildInlineTactileSvg), `web/src/lib/studyPackExport.ts:78` (buildInlineTactileSvg), `web/src/lib/studyPackExport.ts:87` (buildInlineTactileSvg), `web/src/lib/studyPackExport.ts:155` (traceCropToTactileSvg), `web/src/lib/studyPackExport.ts:203` (downloadOfflineStudyPackHtml) *(+9 more)*
- **`triggerDownload`** *(function, L24)* — Called by (4): `web/src/lib/studyPackExport.ts:178` (downloadTactileDiagramSvg), `web/src/lib/studyPackExport.ts:284` (downloadOfflineStudyPackHtml), `web/src/lib/studyTools.ts:279` (downloadBrailleBrf), `web/src/lib/studyTools.ts:305` (downloadTeacherReviewTicket)
- **`buildInlineTactileSvg`** *(function, L36)* — Called by (2): `web/src/lib/studyPackExport.ts:175` (downloadTactileDiagramSvg), `web/src/lib/studyPackExport.ts:223` (downloadOfflineStudyPackHtml)
- **`traceCropToTactileSvg`** *(function, L93)* — Called by (1): `web/src/lib/studyPackExport.ts:177` (downloadTactileDiagramSvg)
- **`downloadTactileDiagramSvg`** *(function, L169)* — Called by (2): `web/src/components/WorkspaceShell.tsx:3522` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:5459` (WorkspaceShell)
- **`downloadOfflineStudyPackHtml`** *(function, L187)* — Called by (2): `web/src/components/WorkspaceShell.tsx:3498` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:5452` (WorkspaceShell)

### `web/src/lib/tutorClient.ts`
- **`getTutorCache`** *(function, L12)* — Called by (1): `web/src/lib/tutorClient.ts:122` (fetchTutorNarration)
- **`setTutorCache`** *(function, L20)* — Called by (3): `web/src/lib/tutorClient.ts:174` (fetchTutorNarration.task), `web/src/lib/tutorClient.ts:175` (fetchTutorNarration.task), `web/src/lib/tutorClient.ts:238` (fetchPageTutorNarrations)
- **`makeBaseBlockCacheKey`** *(function, L30)* — Called by (2): `web/src/lib/tutorClient.ts:120` (fetchTutorNarration), `web/src/lib/tutorClient.ts:238` (fetchPageTutorNarrations)
- **`buildPageContext`** *(function, L38)* — Called by (1): `web/src/components/WorkspaceShell.tsx:385` (WorkspaceShell)
- **`makeCacheKey`** *(function, L81)* — Called by (3): `web/src/lib/ttsClient.ts:256` (synthesizeSpeech), `web/src/lib/ttsClient.ts:257` (synthesizeSpeech), `web/src/lib/tutorClient.ts:114` (fetchTutorNarration)
- **`buildLocalFallback`** *(function, L95)* — Called by (4): `web/src/lib/tutorClient.ts:126` (fetchTutorNarration), `web/src/lib/tutorClient.ts:154` (fetchTutorNarration.task), `web/src/lib/tutorClient.ts:158` (fetchTutorNarration.task), `web/src/lib/tutorClient.ts:179` (fetchTutorNarration.task)
- **`fetchTutorNarration`** *(function, L110)* — Called by (2): `web/src/components/WorkspaceShell.tsx:1206` (WorkspaceShell.playBlock), `web/src/components/WorkspaceShell.tsx:1373` (WorkspaceShell.playBlock)
- **`fetchPageTutorNarrations`** *(function, L191)* — Called by (3): `web/src/components/WorkspaceShell.tsx:747` (WorkspaceShell), `web/src/components/WorkspaceShell.tsx:1989` (WorkspaceShell.scheduleNextPagePrefetch), `web/src/components/WorkspaceShell.tsx:2159` (WorkspaceShell)

### `web/src/lib/voiceCommands.ts`
- **`parseVoiceCommand`** *(function, L24)* — Called by (1): `web/src/lib/voiceCommands.ts:124` (createVoiceCommandListener.start)
- **`isVoiceCommandsSupported`** *(function, L70)* — Called by (1): `web/src/components/WorkspaceShell.tsx:2402` (WorkspaceShell)
- **`createVoiceCommandListener`** *(function, L92)* — Called by (1): `web/src/components/WorkspaceShell.tsx:2418` (WorkspaceShell)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `web/src/types/stemsense.ts` | — | — |
| `web/src/lib/readingOrder.ts` | `normalizeToken`, `getDisplayText`, `detectBlockRole`, `getBlockHeadline`, `humanizeLatexForChip`, `buildDiagramGraphFacts` | — |
| `web/src/components/MathView.tsx` | `MathView` | — |
| `web/src/lib/studyTools.ts` | `readJson`, `writeJson`, `triggerDownload`, `loadPronunciationMap`, `savePronunciationMap`, `loadBookmarks` | — |
| `web/src/lib/parityClient.ts` | `getSavedAuthToken`, `setSavedAuthToken`, `authHeaders`, `convertMathAccessible`, `fetchBrailleDisplayStatus`, `sendBrailleDisplay` | — |
| `web/src/lib/visionProfiles.ts` | `loadVisionSettings`, `saveVisionSettings`, `applyVisionSettingsToDom` | — |
| `web/src/components/VerificationBadge.tsx` | `VerificationBadge` | — |
| `web/src/lib/audioCues.ts` | `setEarconsEnabled`, `areEarconsEnabled`, `getAudioContext`, `playTone`, `playEarcon`, `sonifyBlock` | — |
| `web/src/lib/ttsClient.ts` | `normalizeStudyLang`, `getDefaultVoice`, `normalizeVoiceEntry`, `fetchTtsVoices`, `makeCacheKey`, `abortError` | — |
| `web/src/components/CommandPalette.tsx` | `getFocusableElements`, `trapTabKey`, `CommandPalette` | — |
| `web/src/components/DiagramInspectorPanel.tsx` | `parseClockAnchor`, `buildDeduplicatedChipLabels`, `DiagramInspectorPanel` | — |
| `web/src/components/LibraryHub.tsx` | `extractDocStem`, `formatDisplayDocTitle`, `LibraryHub` | — |
| `web/src/components/ParitySuiteModal.tsx` | `getFocusableElements`, `trapTabKey`, `ParitySuiteModal` | — |
| `web/src/components/ReaderDock.tsx` | `ReaderDock` | — |
| `web/src/components/ReadingMagnifier.tsx` | `getRenderedImageBox`, `escapeCssUrl`, `getVerticalScrollParent`, `ensureWordVisibleForLens`, `getSafeBounds`, `ReadingMagnifier` | — |
| `web/src/components/ScreenMaskRuler.tsx` | `ScreenMaskRuler` | — |
| `web/src/components/StudyDialogs.tsx` | `getFocusableElements`, `trapTabKey`, `getQuizOptionIndex`, `toFriendlyDialogError`, `pickSupportedAudioMime`, `AskPageDialog` | — |
| `web/src/components/StudyToolsModal.tsx` | `getFocusableElements`, `trapTabKey`, `StudyToolsModal` | — |
| `web/src/components/TextbookPageView.tsx` | `getFallbackLang`, `shouldIgnoreBlockKeyEvent`, `TextbookPageView` | — |
| `web/src/components/WordHighlightText.tsx` | `WordHighlightText` | — |
| `web/src/components/WorkspaceShell.tsx` | `setBoundedMap`, `buildPageEndMessage`, `buildTourEndMessage`, `buildFallbackStatusMessage`, `friendlyErrorText`, `getTourStepsForBlock` | — |
| `web/src/lib/sampleData.ts` | `fetchDemoDocument` | — |
| `web/src/lib/studyPackExport.ts` | `escapeHtml`, `triggerDownload`, `buildInlineTactileSvg`, `traceCropToTactileSvg`, `downloadTactileDiagramSvg`, `downloadOfflineStudyPackHtml` | — |
| `web/src/lib/tutorClient.ts` | `getTutorCache`, `setTutorCache`, `makeBaseBlockCacheKey`, `buildPageContext`, `makeCacheKey`, `buildLocalFallback` | — |
| `web/src/lib/voiceCommands.ts` | `parseVoiceCommand`, `isVoiceCommandsSupported`, `createVoiceCommandListener` | — |
| `web/eslint.config.mjs` | — | — |
| `web/next.config.ts` | — | — |
| `web/playwright.config.ts` | — | — |
| `web/postcss.config.mjs` | — | — |
| `web/public/sw.js` | — | — |
| `web/src/app/error.tsx` | `ErrorBoundary` | — |
| `web/src/app/layout.tsx` | `RootLayout` | — |
| `web/src/app/page.tsx` | `HomePage` | — |
