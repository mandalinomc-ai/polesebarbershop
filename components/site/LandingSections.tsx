import { SITE, getMailtoUrl, getMapsUrl, getWhatsAppUrl } from "@/lib/site-config";
import {
  BookingSectionNote,
  FreshaBookingFlow,
} from "@/components/booking/FreshaBookingFlow";
import { ServiceListino, MiniCartDock } from "@/components/booking/ServiceListino";
import { VideoReelGrid } from "@/components/site/VideoReelGrid";
import { ProductVetrina } from "@/components/site/ProductVetrina";
import { SalonLocaleStrip } from "@/components/site/SalonLocaleStrip";
import { SalonVideo } from "@/components/site/SalonVideo";
import { SocialQrGrid } from "@/components/site/SocialQr";
import { FELICE_WORKING_VIDEO } from "@/lib/site-videos";

export function LandingSections() {
  return (
    <>
      <section id="prenota" className="section-pad bg-marble-light marble-accent">
        <div className="eyebrow reveal">Listino &amp; prenotazione</div>
        <h2 className="section-title font-serif reveal reveal-d1">I nostri servizi</h2>
        <div className="booking-layout-grid">
          <ServiceListino />
          <div className="booking-flow-wrap glass-card">
            <BookingSectionNote />
            <FreshaBookingFlow listinoBeside />
          </div>
        </div>
        <MiniCartDock />
        <p className="booking-open-note reveal" style={{ marginTop: "1.5rem" }}>
          {SITE.pricesIncludeVat}
        </p>
      </section>

      <section id="about" className="section-pad bg-marble-light marble-accent">
        <h2 className="section-title font-serif reveal reveal-d1">Felice Polese</h2>
        <div className="about-grid">
          <div className="about-copy">
            <p className="prose reveal reveal-d1">
              <span className="badge-match badge-match-inline">
                Barber Match 2023 · Giovane Talento
              </span>
            </p>
            <p className="prose reveal reveal-d2">
              Felice Polese, giovane talento della barberia italiana, porta la
              tecnica del fade e il taglio sartoriale nel nuovo salone in{" "}
              <strong>{SITE.address}</strong>, {SITE.city}.
            </p>
            <p className="prose reveal reveal-d3">
              In salone trovi <strong>Felice</strong> alla poltrona: taglio, barba e
              colore.
            </p>
            <p className="prose reveal reveal-d3">
              <a
                className="map-link"
                href={getMapsUrl()}
                target="_blank"
                rel="noopener noreferrer"
              >
                📍 Raggiungimi ora su Google Maps
              </a>
            </p>
          </div>
          <div className="about-video glass-card" data-parallax="0.05">
            <SalonVideo
              video={FELICE_WORKING_VIDEO}
              className="felice-video-hero"
            />
          </div>
        </div>
      </section>

      <SalonLocaleStrip />

      <VideoReelGrid />

      <ProductVetrina />

      <section id="social" className="section-pad bg-marble-light marble-accent">
        <div className="eyebrow reveal">Social</div>
        <h2 className="section-title font-serif reveal reveal-d1">Resta in contatto</h2>
        <p className="social-lead reveal reveal-d2">
          Seguici su Instagram, scrivici su WhatsApp o prenota direttamente online.
        </p>
        <SocialQrGrid variant="contact" />
      </section>

      <section id="contact" className="section-pad bg-marble-light marble-accent">
        <div className="eyebrow reveal">Contatti</div>
        <h2 className="section-title font-serif reveal reveal-d1">
          Prenota o scrivici
        </h2>
        <div className="contact-grid">
          <div className="contact-info reveal glass-card" style={{ padding: "1.25rem" }}>
            <p>
              <strong>Indirizzo</strong>
              <br />
              {SITE.addressFull}
            </p>
            <p>
              <strong>Telefono / WhatsApp</strong>
              <br />
              <a href={`tel:${SITE.phoneTel}`} className="contact-link">
                {SITE.phoneDisplay}
              </a>
              <br />
              <a
                href={getWhatsAppUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-whatsapp contact-wa"
              >
                Scrivici su WhatsApp
              </a>
            </p>
            <p>
              <strong>Email</strong>
              <br />
              <a href={getMailtoUrl()} className="contact-link">
                {SITE.email}
              </a>
            </p>
            <p>
              <strong>Orari</strong>
              <br />
              {SITE.hours.monday}
              <br />
              {SITE.hours.tuesday}
              <br />
              {SITE.hours.wednesday}
              <br />
              {SITE.hours.thursday}
              <br />
              {SITE.hours.friday}
              <br />
              {SITE.hours.saturday}
              <br />
              {SITE.hours.sunday}
            </p>
            <p>
              <a
                href={SITE.instagram}
                target="_blank"
                rel="noopener noreferrer"
                className="contact-link"
              >
                {SITE.instagramHandle}
              </a>
              {" · "}
              <a
                href={getMapsUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="contact-link"
              >
                📍 Raggiungimi ora su Google Maps
              </a>
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
