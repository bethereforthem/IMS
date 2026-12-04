/// English, Kinyarwanda and French.
///
/// The web client's dictionary is typed so that a missing translation is a
/// **build failure** rather than a string that silently falls back to English in
/// front of a Kinyarwanda-speaking village leader. This keeps that property: the
/// dictionary is an abstract class, each locale is a subclass, and a member that
/// is not overridden does not compile.
///
/// Adding a string is therefore a four-file change on purpose. That friction is
/// the feature — it is what stops the French build drifting into half-English.
library;

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../branding.dart';

abstract class ImsStrings {
  const ImsStrings();

  String get localeCode;
  String get localeName;

  // ── Identity of the system ────────────────────────────────────────────────
  String get appName;
  String get appDescriptor;

  // ── Common ────────────────────────────────────────────────────────────────
  String get retry;
  String get cancel;
  String get close;
  String get confirm;
  String get search;
  String get loading;
  String get noResults;
  String get signOut;
  String get settings;
  String get unknown;
  String get notRecorded;

  // ── Appearance ────────────────────────────────────────────────────────────
  String get theme;
  String get themeLight;
  String get themeDark;
  String get themeSystem;
  String get themeSystemHint;
  String get language;

  // ── Sign in ───────────────────────────────────────────────────────────────
  String get signInTitle;
  String get badgeNumber;
  String get password;
  String get signIn;

  /// Shown ONLY when the backend actually rejected the credentials.
  String get signInRejected;

  /// Shown when the backend was never reached. Deliberately different wording:
  /// telling an officer their correct badge is wrong is the bug this prevents.
  String get signInUnreachable;

  /// The Java service takes ~90s to boot; this is shown during that window.
  String get backendStarting;
  String get backendUnreachable;
  String get signInNoMobileSurface;
  String get serverAddress;
  String get serverAddressHint;
  String get serverAddressMissing;

  // ── Home ──────────────────────────────────────────────────────────────────
  String get home;
  String get quickActions;
  String get noActionsAvailable;

  // ── Identity verification ─────────────────────────────────────────────────
  String get identityVerification;
  String get identityVerificationSubtitle;
  String get methodIdScan;
  String get methodPassportScan;
  String get methodManualId;
  String get methodFaceScan;
  String get methodNameSearch;
  String get methodPhoneSearch;
  String get nationalId;
  String get passportNumber;
  String get fullName;
  String get phoneNumber;
  String get verify;
  String get scanning;
  String get holdSteady;
  String get identityResolved;
  String get identityCandidates;
  String get identityNoMatch;

  /// A face match never identifies on its own — an officer confirms it.
  String get faceAdvisoryNotice;
  String get confirmThisPerson;
  String get faceMatchUnavailable;
  String get faceModelMissing;
  String get cameraUnavailable;
  String get useManualEntryInstead;

  // ── Clearance check ───────────────────────────────────────────────────────
  String get clearanceCheck;
  String get clearanceCheckSubtitle;
  String get verdictClear;
  String get verdictNotClear;
  String get verdictInconclusive;

  // ── Register ──────────────────────────────────────────────────────────────
  String get suspects;
  String get suspectDetail;
  String get alerts;
  String get noAlerts;
  String get acknowledge;
  String get acknowledged;
  String get cases;
  String get threatLevel;
  String get status;
  String get institution;
  String get classification;

  // ── Community / patrol ────────────────────────────────────────────────────
  String get communityReport;
  String get communityScreening;
  String get submitReport;
  String get reportSubmitted;
  String get myReports;

  // ── Access and errors ─────────────────────────────────────────────────────
  String get accessDenied;
  String get accessDeniedDetail;
  String get clearanceTooLow;
  String get featureUnavailable;
  String get migrationNotApplied;
  String get offlineQueued;
  String get offlineBanner;
  String get locationUnavailable;

  static const List<Locale> supportedLocales = [
    Locale('en'),
    Locale('rw'),
    Locale('fr'),
  ];

  static ImsStrings of(String code) => switch (code) {
        'rw' => const StringsRw(),
        'fr' => const StringsFr(),
        _ => const StringsEn(),
      };
}

// ─────────────────────────────────────────────────────────────────────────────

class StringsEn extends ImsStrings {
  const StringsEn();

  @override String get localeCode => 'en';
  @override String get localeName => 'English';

  @override String get appName => kSystemName;
  @override String get appDescriptor => 'National Intelligence Platform';

  @override String get retry => 'Retry';
  @override String get cancel => 'Cancel';
  @override String get close => 'Close';
  @override String get confirm => 'Confirm';
  @override String get search => 'Search';
  @override String get loading => 'Loading…';
  @override String get noResults => 'No results';
  @override String get signOut => 'Sign out';
  @override String get settings => 'Settings';
  @override String get unknown => 'Unknown';
  @override String get notRecorded => 'Not recorded';

  @override String get theme => 'Appearance';
  @override String get themeLight => 'Light';
  @override String get themeDark => 'Dark';
  @override String get themeSystem => 'Match device';
  @override String get themeSystemHint =>
      'Follows your phone\'s light and dark setting.';
  @override String get language => 'Language';

  @override String get signInTitle => 'Sign in';
  @override String get badgeNumber => 'Badge number';
  @override String get password => 'Password';
  @override String get signIn => 'Sign in';
  @override String get signInRejected =>
      'Badge number or password is incorrect.';
  @override String get signInUnreachable =>
      'Could not reach the server, so your details were not checked. Check the connection and try again.';
  @override String get backendStarting =>
      'The server is starting. This takes about a minute after a restart.';
  @override String get backendUnreachable =>
      'The server is not responding at this address.';
  @override String get signInNoMobileSurface =>
      'This account has no mobile features. Use the web application.';
  @override String get serverAddress => 'Server address';
  @override String get serverAddressHint => 'http://192.168.1.20:8080/api/v1';
  @override String get serverAddressMissing =>
      'No server address is configured. Set one to continue.';

  @override String get home => 'Home';
  @override String get quickActions => 'Quick actions';
  @override String get noActionsAvailable =>
      'Your role has no mobile actions assigned.';

  @override String get identityVerification => 'Identity verification';
  @override String get identityVerificationSubtitle => 'Establish who a person is';
  @override String get methodIdScan => 'Scan national ID';
  @override String get methodPassportScan => 'Scan passport';
  @override String get methodManualId => 'Enter ID number';
  @override String get methodFaceScan => 'Face scan';
  @override String get methodNameSearch => 'Search by name';
  @override String get methodPhoneSearch => 'Search by telephone';
  @override String get nationalId => 'National ID';
  @override String get passportNumber => 'Passport number';
  @override String get fullName => 'Full name';
  @override String get phoneNumber => 'Telephone';
  @override String get verify => 'Verify';
  @override String get scanning => 'Scanning…';
  @override String get holdSteady => 'Hold the document steady inside the frame';
  @override String get identityResolved => 'Identified';
  @override String get identityCandidates => 'Possible matches — confirmation required';
  @override String get identityNoMatch => 'No match in the register';
  @override String get faceAdvisoryNotice =>
      'A face match is advisory. It proposes candidates; you decide. Confirm only if you are certain.';
  @override String get confirmThisPerson => 'Confirm this is the person present';
  @override String get faceMatchUnavailable => 'Face matching is unavailable';
  @override String get faceModelMissing =>
      'No face model is installed on this device, so a face cannot be matched. Use the national ID or passport instead.';
  @override String get cameraUnavailable => 'Camera unavailable';
  @override String get useManualEntryInstead => 'Enter the ID number instead';

  @override String get clearanceCheck => 'Clearance check';
  @override String get clearanceCheckSubtitle => 'Is this person clear?';
  @override String get verdictClear => 'Clear';
  @override String get verdictNotClear => 'Not clear';
  @override String get verdictInconclusive => 'Inconclusive';

  @override String get suspects => 'Register';
  @override String get suspectDetail => 'Record';
  @override String get alerts => 'Alerts';
  @override String get noAlerts => 'No alerts';
  @override String get acknowledge => 'Acknowledge';
  @override String get acknowledged => 'Acknowledged';
  @override String get cases => 'Cases';
  @override String get threatLevel => 'Threat level';
  @override String get status => 'Status';
  @override String get institution => 'Institution';
  @override String get classification => 'Classification';

  @override String get communityReport => 'Community report';
  @override String get communityScreening => 'Community screening';
  @override String get submitReport => 'Submit report';
  @override String get reportSubmitted => 'Report submitted';
  @override String get myReports => 'My reports';

  @override String get accessDenied => 'Access denied';
  @override String get accessDeniedDetail =>
      'Your role does not have permission for this.';
  @override String get clearanceTooLow =>
      'This record is classified above your clearance.';
  @override String get featureUnavailable => 'Not available';
  @override String get migrationNotApplied =>
      'This feature is not enabled on the server yet.';
  @override String get offlineQueued =>
      'Saved on this device. It will be sent when a connection returns.';
  @override String get offlineBanner => 'Offline — captures are being queued';
  @override String get locationUnavailable =>
      'Location unavailable — this record will be saved without coordinates.';
}

// ─────────────────────────────────────────────────────────────────────────────

class StringsRw extends ImsStrings {
  const StringsRw();

  @override String get localeCode => 'rw';
  @override String get localeName => 'Ikinyarwanda';

  @override String get appName => kSystemName;
  @override String get appDescriptor => 'Urubuga rw\'Igihugu rw\'Iperereza';

  @override String get retry => 'Ongera ugerageze';
  @override String get cancel => 'Hagarika';
  @override String get close => 'Funga';
  @override String get confirm => 'Emeza';
  @override String get search => 'Shakisha';
  @override String get loading => 'Biratangira…';
  @override String get noResults => 'Nta gisubizo';
  @override String get signOut => 'Sohoka';
  @override String get settings => 'Igenamiterere';
  @override String get unknown => 'Ntibizwi';
  @override String get notRecorded => 'Ntabwo byanditswe';

  @override String get theme => 'Isura';
  @override String get themeLight => 'Umucyo';
  @override String get themeDark => 'Umwijima';
  @override String get themeSystem => 'Nk\'uko telefone iri';
  @override String get themeSystemHint =>
      'Bikurikira igenamiterere ry\'umucyo n\'umwijima rya telefone yawe.';
  @override String get language => 'Ururimi';

  @override String get signInTitle => 'Injira';
  @override String get badgeNumber => 'Nomero y\'ikirango';
  @override String get password => 'Ijambobanga';
  @override String get signIn => 'Injira';
  @override String get signInRejected =>
      'Nomero y\'ikirango cyangwa ijambobanga si byo.';
  @override String get signInUnreachable =>
      'Ntibyashobotse kugera kuri seriveri, bityo amakuru yawe ntiyagenzuwe. Reba umurongo hanyuma wongere ugerageze.';
  @override String get backendStarting =>
      'Seriveri iratangira. Bifata hafi umunota nyuma yo kongera gutangira.';
  @override String get backendUnreachable =>
      'Seriveri ntiyitaba kuri iyi aderesi.';
  @override String get signInNoMobileSurface =>
      'Iyi konti nta bikorwa ifite kuri telefone. Koresha urubuga.';
  @override String get serverAddress => 'Aderesi ya seriveri';
  @override String get serverAddressHint => 'http://192.168.1.20:8080/api/v1';
  @override String get serverAddressMissing =>
      'Nta aderesi ya seriveri yashyizweho. Shyiraho imwe kugira ngo ukomeze.';

  @override String get home => 'Ahabanza';
  @override String get quickActions => 'Ibikorwa byihuse';
  @override String get noActionsAvailable =>
      'Uruhare rwawe nta bikorwa bya telefone rufite.';

  @override String get identityVerification => 'Kugenzura umwirondoro';
  @override String get identityVerificationSubtitle => 'Menya uwo uyu muntu ari we';
  @override String get methodIdScan => 'Sikana indangamuntu';
  @override String get methodPassportScan => 'Sikana pasiporo';
  @override String get methodManualId => 'Andika nomero y\'indangamuntu';
  @override String get methodFaceScan => 'Sikana isura';
  @override String get methodNameSearch => 'Shakisha ku izina';
  @override String get methodPhoneSearch => 'Shakisha kuri telefone';
  @override String get nationalId => 'Indangamuntu';
  @override String get passportNumber => 'Nomero ya pasiporo';
  @override String get fullName => 'Amazina yose';
  @override String get phoneNumber => 'Telefone';
  @override String get verify => 'Genzura';
  @override String get scanning => 'Birasikanwa…';
  @override String get holdSteady => 'Fata inyandiko neza muri kadiri';
  @override String get identityResolved => 'Yamenyekanye';
  @override String get identityCandidates => 'Abashobora kuba ari we — bisaba kwemezwa';
  @override String get identityNoMatch => 'Nta wuhuye mu gitabo';
  @override String get faceAdvisoryNotice =>
      'Guhuza isura ni inama gusa. Byerekana abashobora kuba ari we; wowe ufata icyemezo. Emeza gusa niba ubyizeye.';
  @override String get confirmThisPerson => 'Emeza ko ari uyu muntu uhari';
  @override String get faceMatchUnavailable => 'Guhuza isura ntibishoboka';
  @override String get faceModelMissing =>
      'Nta moderi y\'isura iri kuri iyi telefone, bityo isura ntishobora guhuzwa. Koresha indangamuntu cyangwa pasiporo.';
  @override String get cameraUnavailable => 'Kamera ntiboneka';
  @override String get useManualEntryInstead => 'Andika nomero y\'indangamuntu';

  @override String get clearanceCheck => 'Kugenzura umutekano';
  @override String get clearanceCheckSubtitle => 'Ese uyu muntu ni umwere?';
  @override String get verdictClear => 'Ni umwere';
  @override String get verdictNotClear => 'Si umwere';
  @override String get verdictInconclusive => 'Ntibisobanutse';

  @override String get suspects => 'Igitabo';
  @override String get suspectDetail => 'Inyandiko';
  @override String get alerts => 'Imiburo';
  @override String get noAlerts => 'Nta muburo';
  @override String get acknowledge => 'Emeza ko wabonye';
  @override String get acknowledged => 'Byemejwe';
  @override String get cases => 'Imanza';
  @override String get threatLevel => 'Urwego rw\'akaga';
  @override String get status => 'Imimerere';
  @override String get institution => 'Ikigo';
  @override String get classification => 'Urwego rw\'ibanga';

  @override String get communityReport => 'Raporo y\'umuturanyi';
  @override String get communityScreening => 'Kugenzura umuturanyi';
  @override String get submitReport => 'Ohereza raporo';
  @override String get reportSubmitted => 'Raporo yoherejwe';
  @override String get myReports => 'Raporo zanjye';

  @override String get accessDenied => 'Ntabwo wemerewe';
  @override String get accessDeniedDetail =>
      'Uruhare rwawe ntabwo rwemerewe ibi.';
  @override String get clearanceTooLow =>
      'Iyi nyandiko iri mu rwego rw\'ibanga ruri hejuru y\'urwawe.';
  @override String get featureUnavailable => 'Ntibiboneka';
  @override String get migrationNotApplied =>
      'Iki gikorwa nticyarashyirwaho kuri seriveri.';
  @override String get offlineQueued =>
      'Byabitswe kuri iyi telefone. Bizoherezwa umurongo nugaruka.';
  @override String get offlineBanner => 'Nta murongo — ibyafashwe birategereje';
  @override String get locationUnavailable =>
      'Aho uherereye ntiboneka — iyi nyandiko izabikwa nta koridone.';
}

// ─────────────────────────────────────────────────────────────────────────────

class StringsFr extends ImsStrings {
  const StringsFr();

  @override String get localeCode => 'fr';
  @override String get localeName => 'Français';

  @override String get appName => kSystemName;
  @override String get appDescriptor => 'Plateforme nationale de renseignement';

  @override String get retry => 'Réessayer';
  @override String get cancel => 'Annuler';
  @override String get close => 'Fermer';
  @override String get confirm => 'Confirmer';
  @override String get search => 'Rechercher';
  @override String get loading => 'Chargement…';
  @override String get noResults => 'Aucun résultat';
  @override String get signOut => 'Se déconnecter';
  @override String get settings => 'Paramètres';
  @override String get unknown => 'Inconnu';
  @override String get notRecorded => 'Non renseigné';

  @override String get theme => 'Apparence';
  @override String get themeLight => 'Clair';
  @override String get themeDark => 'Sombre';
  @override String get themeSystem => 'Selon l\'appareil';
  @override String get themeSystemHint =>
      'Suit le réglage clair/sombre de votre téléphone.';
  @override String get language => 'Langue';

  @override String get signInTitle => 'Connexion';
  @override String get badgeNumber => 'Numéro de matricule';
  @override String get password => 'Mot de passe';
  @override String get signIn => 'Se connecter';
  @override String get signInRejected =>
      'Numéro de matricule ou mot de passe incorrect.';
  @override String get signInUnreachable =>
      'Le serveur est injoignable ; vos identifiants n\'ont donc pas été vérifiés. Vérifiez la connexion et réessayez.';
  @override String get backendStarting =>
      'Le serveur démarre. Cela prend environ une minute après un redémarrage.';
  @override String get backendUnreachable =>
      'Le serveur ne répond pas à cette adresse.';
  @override String get signInNoMobileSurface =>
      'Ce compte n\'a aucune fonction mobile. Utilisez l\'application web.';
  @override String get serverAddress => 'Adresse du serveur';
  @override String get serverAddressHint => 'http://192.168.1.20:8080/api/v1';
  @override String get serverAddressMissing =>
      'Aucune adresse de serveur n\'est configurée. Renseignez-en une pour continuer.';

  @override String get home => 'Accueil';
  @override String get quickActions => 'Actions rapides';
  @override String get noActionsAvailable =>
      'Votre rôle n\'a aucune action mobile attribuée.';

  @override String get identityVerification => 'Vérification d\'identité';
  @override String get identityVerificationSubtitle =>
      'Établir l\'identité d\'une personne';
  @override String get methodIdScan => 'Scanner la carte d\'identité';
  @override String get methodPassportScan => 'Scanner le passeport';
  @override String get methodManualId => 'Saisir le numéro d\'identité';
  @override String get methodFaceScan => 'Reconnaissance faciale';
  @override String get methodNameSearch => 'Rechercher par nom';
  @override String get methodPhoneSearch => 'Rechercher par téléphone';
  @override String get nationalId => 'Carte d\'identité';
  @override String get passportNumber => 'Numéro de passeport';
  @override String get fullName => 'Nom complet';
  @override String get phoneNumber => 'Téléphone';
  @override String get verify => 'Vérifier';
  @override String get scanning => 'Analyse…';
  @override String get holdSteady => 'Maintenez le document dans le cadre';
  @override String get identityResolved => 'Identifié';
  @override String get identityCandidates =>
      'Correspondances possibles — confirmation requise';
  @override String get identityNoMatch => 'Aucune correspondance au registre';
  @override String get faceAdvisoryNotice =>
      'Une correspondance faciale est consultative. Elle propose des candidats ; vous décidez. Ne confirmez que si vous êtes certain.';
  @override String get confirmThisPerson =>
      'Confirmer qu\'il s\'agit de la personne présente';
  @override String get faceMatchUnavailable =>
      'La correspondance faciale est indisponible';
  @override String get faceModelMissing =>
      'Aucun modèle facial n\'est installé sur cet appareil ; le visage ne peut pas être comparé. Utilisez la carte d\'identité ou le passeport.';
  @override String get cameraUnavailable => 'Caméra indisponible';
  @override String get useManualEntryInstead => 'Saisir le numéro d\'identité';

  @override String get clearanceCheck => 'Contrôle de situation';
  @override String get clearanceCheckSubtitle => 'Cette personne est-elle en règle ?';
  @override String get verdictClear => 'En règle';
  @override String get verdictNotClear => 'Pas en règle';
  @override String get verdictInconclusive => 'Non concluant';

  @override String get suspects => 'Registre';
  @override String get suspectDetail => 'Fiche';
  @override String get alerts => 'Alertes';
  @override String get noAlerts => 'Aucune alerte';
  @override String get acknowledge => 'Accuser réception';
  @override String get acknowledged => 'Réception accusée';
  @override String get cases => 'Affaires';
  @override String get threatLevel => 'Niveau de menace';
  @override String get status => 'Statut';
  @override String get institution => 'Institution';
  @override String get classification => 'Classification';

  @override String get communityReport => 'Signalement communautaire';
  @override String get communityScreening => 'Contrôle communautaire';
  @override String get submitReport => 'Envoyer le signalement';
  @override String get reportSubmitted => 'Signalement envoyé';
  @override String get myReports => 'Mes signalements';

  @override String get accessDenied => 'Accès refusé';
  @override String get accessDeniedDetail =>
      'Votre rôle n\'a pas l\'autorisation nécessaire.';
  @override String get clearanceTooLow =>
      'Cette fiche est classifiée au-dessus de votre habilitation.';
  @override String get featureUnavailable => 'Indisponible';
  @override String get migrationNotApplied =>
      'Cette fonction n\'est pas encore activée sur le serveur.';
  @override String get offlineQueued =>
      'Enregistré sur cet appareil. L\'envoi se fera au retour de la connexion.';
  @override String get offlineBanner => 'Hors ligne — les saisies sont mises en file';
  @override String get locationUnavailable =>
      'Position indisponible — cette fiche sera enregistrée sans coordonnées.';
}

// ─────────────────────────────────────────────────────────────────────────────

/// The active locale. Defaults to English; changed from Settings.
final localeCodeProvider = StateProvider<String>((ref) => 'en');

final stringsProvider = Provider<ImsStrings>((ref) {
  return ImsStrings.of(ref.watch(localeCodeProvider));
});
