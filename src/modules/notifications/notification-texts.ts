import { type Locale, type NotificationType, Role } from '../../generated/prisma/client';

/**
 * Textos de las notificaciones push (se muestran con Nido cerrado, sin la traducción de la web).
 * Copia de `Notifications.content` de los mensajes del frontend: mantener ambos en sincronía.
 * `{property}` se sustituye por el título del anuncio.
 */
const TEXTS: Record<Locale, Partial<Record<NotificationType, { title: string; message: string }>>> = {
  "es": {
    "property_accepted": {
      "title": "Propiedad aceptada y publicada",
      "message": "La información enviada para «{property}» fue validada. Su anuncio ya está publicado."
    },
    "property_rejected": {
      "title": "Propiedad no aprobada",
      "message": "La información enviada para «{property}» no fue aprobada. Revise los detalles y vuelva a enviarla a revisión."
    },
    "property_changes_requested": {
      "title": "Ajustes solicitados en su anuncio",
      "message": "Revisamos «{property}» y necesitamos algunos ajustes. Consulte los comentarios y vuelva a enviarlo a revisión."
    },
    "property_expiring": {
      "title": "Su anuncio está por vencer",
      "message": "«{property}» dejará de mostrarse pronto en el catálogo. Revise la fecha en Mis propiedades."
    },
    "property_paused": {
      "title": "Anuncio suspendido por administración",
      "message": "«{property}» ya no se muestra en el catálogo. Consulte el motivo, corríjalo y envíelo a revisión."
    },
    "property_reactivated": {
      "title": "Anuncio publicado de nuevo",
      "message": "Administración reactivó «{property}». Vuelve a mostrarse en el catálogo."
    },
    "property_submitted": {
      "title": "Nuevo anuncio por revisar",
      "message": "«{property}» se envió a revisión y espera su decisión."
    },
    "property_sensitive_edit": {
      "title": "Cambio por comprobar en un anuncio",
      "message": "«{property}» cambió el contacto o bajó mucho de precio después de aprobarse. Compruébelo en Propiedades."
    },
    "property_reported": {
      "title": "Anuncio denunciado",
      "message": "«{property}» recibió una denuncia y espera su revisión."
    },
    "report_upheld": {
      "title": "Tomamos medidas sobre su denuncia",
      "message": "Revisamos «{property}» y tomamos las medidas oportunas. Gracias por avisarnos."
    },
    "report_dismissed": {
      "title": "Revisamos su denuncia",
      "message": "Revisamos «{property}» y no encontramos motivos para actuar. Gracias por avisarnos."
    },
    "verification_approved": {
      "title": "Verificación aprobada",
      "message": "Su perfil de anunciante fue aprobado. Consulte su verificación para ver el detalle."
    },
    "verification_changes_requested": {
      "title": "Su verificación requiere correcciones",
      "message": "Revise las observaciones de la revisión y corrija la información solicitada."
    },
    "verification_rejected": {
      "title": "Verificación no aprobada",
      "message": "Su solicitud de verificación no fue aprobada. Consulte las observaciones y los pasos disponibles."
    },
    "verification_suspended": {
      "title": "Verificación suspendida",
      "message": "Su perfil de anunciante fue suspendido. Revise los detalles en Verificación."
    }
  },
  "en": {
    "property_accepted": {
      "title": "Property accepted and published",
      "message": "The information submitted for “{property}” has been validated. Your listing is now published."
    },
    "property_rejected": {
      "title": "Property not approved",
      "message": "The information submitted for “{property}” was not approved. Review the details and submit it for review again."
    },
    "property_changes_requested": {
      "title": "Changes requested for your listing",
      "message": "We reviewed “{property}” and need a few changes. Check the comments and submit it for review again."
    },
    "property_expiring": {
      "title": "Your listing is about to expire",
      "message": "“{property}” will soon stop being shown in the catalogue. Check the date in My properties."
    },
    "property_paused": {
      "title": "Listing suspended by administration",
      "message": "“{property}” is no longer shown in the catalogue. Check the reason, correct it and submit it for review."
    },
    "property_reactivated": {
      "title": "Listing published again",
      "message": "Administration reactivated “{property}”. It is shown in the catalogue again."
    },
    "property_submitted": {
      "title": "New listing to review",
      "message": "“{property}” was submitted for review and is awaiting your decision."
    },
    "property_sensitive_edit": {
      "title": "Listing change to check",
      "message": "The contact details or price of “{property}” changed significantly after approval. Check it under Properties."
    },
    "property_reported": {
      "title": "Listing reported",
      "message": "“{property}” was reported and is awaiting your review."
    },
    "report_upheld": {
      "title": "We acted on your report",
      "message": "We reviewed “{property}” and took appropriate action. Thank you for letting us know."
    },
    "report_dismissed": {
      "title": "We reviewed your report",
      "message": "We reviewed “{property}” and found no reason to act. Thank you for letting us know."
    },
    "verification_approved": {
      "title": "Verification approved",
      "message": "Your advertiser profile was approved. Open your verification to see the details."
    },
    "verification_changes_requested": {
      "title": "Your verification needs changes",
      "message": "Read the review comments and correct the requested information."
    },
    "verification_rejected": {
      "title": "Verification not approved",
      "message": "Your verification application was not approved. See the comments and available next steps."
    },
    "verification_suspended": {
      "title": "Verification suspended",
      "message": "Your advertiser profile was suspended. See the details under Verification."
    }
  },
  "de_CH": {
    "property_accepted": {
      "title": "Immobilie angenommen und veröffentlicht",
      "message": "Die für «{property}» übermittelten Angaben wurden geprüft. Ihr Inserat ist jetzt veröffentlicht."
    },
    "property_rejected": {
      "title": "Immobilie nicht freigegeben",
      "message": "Die für «{property}» übermittelten Angaben wurden nicht freigegeben. Prüfen Sie die Details und reichen Sie sie erneut zur Prüfung ein."
    },
    "property_changes_requested": {
      "title": "Anpassungen an Ihrem Inserat erforderlich",
      "message": "Wir haben «{property}» geprüft und benötigen einige Anpassungen. Lesen Sie die Kommentare und reichen Sie es erneut zur Prüfung ein."
    },
    "property_expiring": {
      "title": "Ihr Inserat läuft bald ab",
      "message": "«{property}» wird bald nicht mehr im Katalog angezeigt. Prüfen Sie das Datum unter Meine Immobilien."
    },
    "property_paused": {
      "title": "Inserat von der Administration gesperrt",
      "message": "«{property}» wird nicht mehr im Katalog angezeigt. Lesen Sie den Grund, korrigieren Sie das Inserat und reichen Sie es zur Prüfung ein."
    },
    "property_reactivated": {
      "title": "Inserat wieder veröffentlicht",
      "message": "Die Administration hat «{property}» reaktiviert. Das Inserat wird wieder im Katalog angezeigt."
    },
    "property_submitted": {
      "title": "Neues Inserat zur Prüfung",
      "message": "«{property}» wurde zur Prüfung eingereicht und wartet auf Ihre Entscheidung."
    },
    "property_sensitive_edit": {
      "title": "Änderung an einem Inserat prüfen",
      "message": "Bei «{property}» wurden nach der Freigabe die Kontaktdaten geändert oder der Preis stark gesenkt. Prüfen Sie es unter Immobilien."
    },
    "property_reported": {
      "title": "Inserat gemeldet",
      "message": "«{property}» wurde gemeldet und wartet auf Ihre Prüfung."
    },
    "report_upheld": {
      "title": "Wir haben auf Ihre Meldung reagiert",
      "message": "Wir haben «{property}» geprüft und die nötigen Massnahmen ergriffen. Danke für Ihren Hinweis."
    },
    "report_dismissed": {
      "title": "Wir haben Ihre Meldung geprüft",
      "message": "Wir haben «{property}» geprüft und keinen Grund zum Handeln gefunden. Danke für Ihren Hinweis."
    },
    "verification_approved": {
      "title": "Verifizierung genehmigt",
      "message": "Ihr Inserentenprofil wurde genehmigt. Details finden Sie in Ihrer Verifizierung."
    },
    "verification_changes_requested": {
      "title": "Ihre Verifizierung erfordert Korrekturen",
      "message": "Lesen Sie die Bemerkungen der Prüfung und korrigieren Sie die angeforderten Angaben."
    },
    "verification_rejected": {
      "title": "Verifizierung nicht freigegeben",
      "message": "Ihr Verifizierungsantrag wurde nicht genehmigt. Sehen Sie sich die Bemerkungen und die nächsten Schritte an."
    },
    "verification_suspended": {
      "title": "Verifizierung gesperrt",
      "message": "Ihr Inserentenprofil wurde gesperrt. Details finden Sie unter Verifizierung."
    }
  },
  "fr": {
    "property_accepted": {
      "title": "Bien accepté et publié",
      "message": "Les informations transmises pour « {property} » ont été validées. Votre annonce est désormais publiée."
    },
    "property_rejected": {
      "title": "Bien non approuvé",
      "message": "Les informations transmises pour « {property} » n'ont pas été approuvées. Vérifiez les détails et soumettez-le à nouveau à révision."
    },
    "property_changes_requested": {
      "title": "Modifications demandées pour votre annonce",
      "message": "Nous avons examiné « {property} » et quelques modifications sont nécessaires. Consultez les commentaires et soumettez-la à nouveau à révision."
    },
    "property_expiring": {
      "title": "Votre annonce arrive à échéance",
      "message": "« {property} » cessera bientôt d'être affichée dans le catalogue. Vérifiez la date dans Mes biens."
    },
    "property_paused": {
      "title": "Annonce suspendue par l'administration",
      "message": "« {property} » n'est plus affichée dans le catalogue. Consultez le motif, corrigez l'annonce et soumettez-la à révision."
    },
    "property_reactivated": {
      "title": "Annonce de nouveau publiée",
      "message": "L'administration a réactivé « {property} ». L'annonce est de nouveau affichée dans le catalogue."
    },
    "property_submitted": {
      "title": "Nouvelle annonce à examiner",
      "message": "« {property} » a été soumise à révision et attend votre décision."
    },
    "property_sensitive_edit": {
      "title": "Modification d'une annonce à vérifier",
      "message": "Les coordonnées de « {property} » ont changé ou son prix a fortement baissé après son approbation. Vérifiez-la dans Biens."
    },
    "property_reported": {
      "title": "Annonce signalée",
      "message": "« {property} » a été signalée et attend votre examen."
    },
    "report_upheld": {
      "title": "Nous avons donné suite à votre signalement",
      "message": "Nous avons examiné « {property} » et pris les mesures nécessaires. Merci de nous avoir prévenus."
    },
    "report_dismissed": {
      "title": "Nous avons examiné votre signalement",
      "message": "Nous avons examiné « {property} » et n'avons trouvé aucun motif d'intervention. Merci de nous avoir prévenus."
    },
    "verification_approved": {
      "title": "Vérification approuvée",
      "message": "Votre profil d'annonceur a été approuvé. Consultez votre vérification pour en voir le détail."
    },
    "verification_changes_requested": {
      "title": "Votre vérification nécessite des corrections",
      "message": "Consultez les observations de la vérification et corrigez les informations demandées."
    },
    "verification_rejected": {
      "title": "Vérification non approuvée",
      "message": "Votre demande de vérification n'a pas été approuvée. Consultez les observations et les étapes possibles."
    },
    "verification_suspended": {
      "title": "Vérification suspendue",
      "message": "Votre profil d'annonceur a été suspendu. Consultez les détails dans Vérification."
    }
  },
  "it": {
    "property_accepted": {
      "title": "Immobile accettato e pubblicato",
      "message": "Le informazioni inviate per «{property}» sono state convalidate. Il suo annuncio è ora pubblicato."
    },
    "property_rejected": {
      "title": "Immobile non approvato",
      "message": "Le informazioni inviate per «{property}» non sono state approvate. Controlli i dettagli e le invii di nuovo per la verifica."
    },
    "property_changes_requested": {
      "title": "Modifiche richieste per il suo annuncio",
      "message": "Abbiamo esaminato «{property}» e sono necessarie alcune modifiche. Consulti i commenti e lo invii di nuovo per la verifica."
    },
    "property_expiring": {
      "title": "Il suo annuncio sta per scadere",
      "message": "«{property}» presto non sarà più visibile nel catalogo. Controlli la data in I miei immobili."
    },
    "property_paused": {
      "title": "Annuncio sospeso dall'amministrazione",
      "message": "«{property}» non è più visibile nel catalogo. Consulti il motivo, corregga l'annuncio e lo invii per la verifica."
    },
    "property_reactivated": {
      "title": "Annuncio di nuovo pubblicato",
      "message": "L'amministrazione ha riattivato «{property}». L'annuncio è di nuovo visibile nel catalogo."
    },
    "property_submitted": {
      "title": "Nuovo annuncio da verificare",
      "message": "«{property}» è stato inviato per la verifica e attende la sua decisione."
    },
    "property_sensitive_edit": {
      "title": "Modifica di un annuncio da controllare",
      "message": "I contatti di «{property}» sono cambiati o il prezzo è diminuito molto dopo l'approvazione. Lo controlli in Immobili."
    },
    "property_reported": {
      "title": "Annuncio segnalato",
      "message": "«{property}» è stato segnalato e attende la sua verifica."
    },
    "report_upheld": {
      "title": "Abbiamo dato seguito alla sua segnalazione",
      "message": "Abbiamo esaminato «{property}» e adottato le misure necessarie. Grazie per averci avvisato."
    },
    "report_dismissed": {
      "title": "Abbiamo esaminato la sua segnalazione",
      "message": "Abbiamo esaminato «{property}» e non abbiamo trovato motivi per intervenire. Grazie per averci avvisato."
    },
    "verification_approved": {
      "title": "Verifica approvata",
      "message": "Il suo profilo di inserzionista è stato approvato. Consulti la sua verifica per vedere i dettagli."
    },
    "verification_changes_requested": {
      "title": "La sua verifica richiede correzioni",
      "message": "Legga le osservazioni e corregga le informazioni richieste."
    },
    "verification_rejected": {
      "title": "Verifica non approvata",
      "message": "La sua richiesta di verifica non è stata approvata. Consulti le osservazioni e i passi possibili."
    },
    "verification_suspended": {
      "title": "Verifica sospesa",
      "message": "Il suo profilo di inserzionista è stato sospeso. Consulti i dettagli in Verifica."
    }
  }
};

/** Página de la web donde se ve el aviso. */
export function notificationPath(type: NotificationType, role: Role): string {
  if (role !== Role.ADMIN) return '/dashboard/notificaciones';
  return type === 'property_reported' ? '/admin/denuncias' : '/admin/propiedades';
}

export function hasNotificationText(type: NotificationType): boolean {
  return TEXTS.es[type] !== undefined;
}

export function notificationText(
  locale: Locale,
  type: NotificationType,
  params: { propertyTitle?: string } | null,
): { title: string; body: string } {
  const text = TEXTS[locale]?.[type] ?? TEXTS.es[type];
  if (!text) return { title: 'Nido', body: '' };
  return { title: text.title, body: text.message.replace('{property}', () => params?.propertyTitle ?? '') };
}
