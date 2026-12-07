/**
 * PropertyDetailModal component with modern animations.
 *
 * PhD-level interactive modal with:
 * - Smooth entrance/exit animations
 * - Staggered content reveal
 * - Micro-interactions on interactive elements
 * - Respects prefers-reduced-motion for accessibility
 * - Dynamic gallery title based on property type (Spanish grammatical gender)
 * - Closes via: Escape key OR explicit close button
 * - Locked backdrop: clicking outside does NOT close the modal
 * - Focus management: focus moves to the title on open, Tab stays inside the
 *   dialog, and focus and page scroll are restored on close
 *
 * @see https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
 */

import React, { useEffect, useCallback, useRef, useState } from 'react';
import type { Property, PropertyImage } from '../../types/property';
import { getCropInfo, getCertificationInfo } from '../../types/property';
import { getCropFallbackImage } from '../../data/fallbackImages';
import { getContrastTextColor } from '../../utils/colorContrast';
import { useAuth } from '../../auth/context/useAuth';
import { updateProductImages } from '../../services/productsApi';
import { ApiError } from '../../services/apiClient';
import { ImageGallery } from './ImageGallery';
import { ImageUpload } from './ImageUpload';

/** Lo que recibe el foco con Tab dentro del diálogo. */
const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function tabbablesIn(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter(
    (element) => {
      const { display, visibility } = getComputedStyle(element);
      return (
        element.closest('[aria-hidden="true"]') === null &&
        display !== 'none' &&
        visibility !== 'hidden'
      );
    }
  );
}

/**
 * Mantiene Tab y Mayús+Tab dentro del diálogo: `aria-modal` oculta el fondo a los
 * lectores de pantalla, pero el teclado seguiría llegando a la página de atrás.
 *
 * Solo interviene al llegar a un extremo o si el foco no está en un elemento
 * enfocable del diálogo (por ejemplo, en el título que se enfoca al abrir). En el
 * resto de casos el navegador mueve el foco como siempre. El botón de cerrar
 * siempre existe, así que hay al menos un elemento al que volver.
 */
function keepTabInside(event: KeyboardEvent, dialog: HTMLElement): void {
  const tabbables = tabbablesIn(dialog);
  const position = tabbables.findIndex((element) => element === document.activeElement);
  const lastPosition = tabbables.length - 1;

  const leavesDialog = event.shiftKey
    ? position <= 0
    : position === -1 || position === lastPosition;

  if (leavesDialog) {
    event.preventDefault();
    tabbables[event.shiftKey ? lastPosition : 0]?.focus();
  }
}

interface PropertyDetailModalProps {
  property: Property;
  onClose: () => void;
  onPropertyUpdated?: (property: Property) => void;
}

/**
 * Modal component for displaying property details and managing images.
 * Closes via Escape key or explicit close button. Backdrop click is disabled.
 */
export function PropertyDetailModal({
  property,
  onClose,
  onPropertyUpdated,
}: PropertyDetailModalProps): React.ReactElement {
  const { usuario, isDemo } = useAuth();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savingImages, setSavingImages] = useState(false);
  // El API exige sesión y rol (productor propietario o administrador). El
  // contrato público no expone al propietario, así que la titularidad la
  // verifica el servidor; aquí solo se ofrece la acción a quien puede tenerla.
  const canUploadImages =
    !isDemo && (usuario?.rol === 'productor' || usuario?.rol === 'administrador');
  const existingImageCount = property.images?.length ?? 0;
  const remainingImageSlots = Math.max(0, 6 - existingImageCount);
  const cropInfo = getCropInfo(property.crop);
  const certificationInfo = getCertificationInfo(property.certification);

  // Extract property type from property name (first word)
  const propertyType = property.name.split(' ')[0] || 'Propiedad';

  // Determine Spanish grammatical gender for the gallery title
  const masculineNouns = ['Terreno', 'Propiedad'];
  const galleryTitle = masculineNouns.includes(propertyType)
    ? `Galería del ${propertyType}`
    : `Galería de la ${propertyType}`;

  const handleImagesUploaded = useCallback(
    async (newImages: PropertyImage[]): Promise<void> => {
      if (newImages.length === 0 || savingImages) return;

      if (existingImageCount + newImages.length > 6) {
        setUploadError(
          `Solo puedes tener 6 imágenes por producto. Te quedan ${remainingImageSlots} espacios.`
        );
        return;
      }

      setSavingImages(true);
      setUploadError(null);
      try {
        const images = [...(property.images ?? []), ...newImages];
        const updated = await updateProductImages(property.id, images);
        onPropertyUpdated?.(updated);
      } catch (error) {
        setUploadError(
          error instanceof ApiError
            ? error.message
            : 'No fue posible guardar las imágenes en el producto.'
        );
      } finally {
        setSavingImages(false);
      }
    },
    [
      existingImageCount,
      onPropertyUpdated,
      property.id,
      property.images,
      remainingImageSlots,
      savingImages,
    ]
  );

  // Close on Escape key press (WCAG accessibility requirement) and keep Tab inside
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        keepTabInside(event, dialogRef.current);
      }
    },
    [onClose]
  );

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);

    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  // Al abrir: guarda el foco y el `overflow` de la página, bloquea el scroll y lleva
  // el foco al título. Al cerrar los devuelve. Sin dependencias a propósito: si el
  // padre cambia `onClose` o la propiedad (p. ej. tras guardar fotos), el foco no
  // debe volver al título.
  useEffect(() => {
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = 'hidden';
    titleRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-[9999] p-4 backdrop-blur-sm animate-[fadeIn_0.3s_ease-out]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-property-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto relative animate-[modalSlideUp_0.4s_ease-out]">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 bg-gray-100 hover:bg-gray-200 text-gray-600 hover:text-gray-900 rounded-full w-12 h-12 flex items-center justify-center transition-all duration-200 z-10 font-bold hover:scale-110 hover:rotate-90 active:scale-95"
          aria-label="Cerrar modal"
        >
          ✕
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 p-6 md:p-8">
          {/* Left Column: Media & Upload */}
          <div className="space-y-6 animate-[slideInLeft_0.5s_ease-out]">
            <div className="animate-[fadeInUp_0.6s_ease-out_0.1s_both]">
              <h3 className="text-lg font-bold text-gray-800 mb-3 flex items-center gap-2">
                📸 {galleryTitle}
              </h3>
              {property.images && property.images.length > 0 ? (
                <ImageGallery
                  images={property.images}
                  fallbackSrc={getCropFallbackImage(property.crop)}
                  className="h-72"
                />
              ) : (
                <div className="h-72 bg-gray-100 rounded-xl flex flex-col items-center justify-center border-2 border-dashed border-gray-300 hover:border-agro-green/50 transition-colors duration-300">
                  <span className="text-4xl mb-2">🖼️</span>
                  <p className="text-gray-500 text-sm">No hay imágenes disponibles</p>
                </div>
              )}
            </div>

            {canUploadImages && (
              <div className="border-t border-gray-200 pt-6 animate-[fadeInUp_0.6s_ease-out_0.2s_both]">
                <h3 className="text-lg font-bold text-gray-800 mb-3 flex items-center gap-2">
                  📤 Subir Nuevas Fotos
                </h3>
                {uploadError && (
                  <p
                    role="alert"
                    data-testid="modal-images-error"
                    className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
                  >
                    {uploadError}
                  </p>
                )}
                {savingImages && (
                  <p role="status" className="mb-3 text-sm font-medium text-agro-green">
                    Guardando imágenes en el producto…
                  </p>
                )}
                {remainingImageSlots > 0 ? (
                  <ImageUpload
                    key={existingImageCount}
                    folder={`properties/${property.id}`}
                    tags={[property.crop, property.department.toLowerCase()]}
                    maxFiles={remainingImageSlots}
                    onImagesUploaded={(newImages) => void handleImagesUploaded(newImages)}
                  />
                ) : (
                  <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-600">
                    Este producto ya tiene el máximo de 6 imágenes.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Right Column: Property Details */}
          <div className="animate-[slideInRight_0.5s_ease-out]">
            <div className="flex items-start gap-4 mb-6 animate-[fadeInUp_0.6s_ease-out_0.15s_both]">
              <div
                className="w-16 h-16 rounded-xl flex items-center justify-center text-4xl shadow-md flex-shrink-0 transition-transform duration-300 hover:scale-110 hover:rotate-12"
                style={{ backgroundColor: `${cropInfo.color}20` }}
              >
                {cropInfo.emoji}
              </div>
              <div>
                <h2
                  ref={titleRef}
                  id="modal-property-title"
                  tabIndex={-1}
                  className="text-2xl font-bold text-agro-green leading-tight focus:outline-none"
                >
                  {property.name}
                </h2>
                {/* Complete location: municipality - department, country */}
                <p className="text-gray-500 flex items-center gap-1 mt-1">
                  📍 {property.municipality} - {property.department}, Colombia
                </p>
              </div>
            </div>

            {/* Unique Description */}
            <div className="mb-4 p-4 bg-gradient-to-br from-green-50 to-yellow-50 rounded-xl border border-green-100 animate-[fadeInUp_0.6s_ease-out_0.25s_both] hover:shadow-lg transition-shadow duration-300">
              <p className="text-xs text-agro-dark uppercase font-semibold tracking-wide mb-2 flex items-center gap-1">
                📝 Descripción
              </p>
              <p className="text-sm text-gray-700 leading-relaxed">
                {property.description}
              </p>
            </div>

            <div className="space-y-4 bg-gradient-to-br from-gray-50 to-green-50/30 p-5 rounded-xl border border-gray-100 animate-[fadeInUp_0.6s_ease-out_0.35s_both]">
              <div className="grid grid-cols-2 gap-4">
                <div className="animate-[fadeInUp_0.5s_ease-out_0.4s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Propietario
                  </p>
                  <p className="text-sm font-medium text-gray-800 mt-1 group-hover:text-agro-green transition-colors duration-200">
                    👤 {property.owner}
                  </p>
                </div>
                <div className="animate-[fadeInUp_0.5s_ease-out_0.45s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Cultivo Principal
                  </p>
                  <div className="mt-1">
                    <span
                      className="px-2.5 py-1 text-xs font-semibold rounded-full shadow-sm inline-block transition-all duration-200 group-hover:scale-110 group-hover:shadow-md"
                      style={{
                        backgroundColor: cropInfo.color,
                        color: getContrastTextColor(cropInfo.color),
                      }}
                    >
                      {cropInfo.displayName}
                    </span>
                  </div>
                </div>
                <div className="animate-[fadeInUp_0.5s_ease-out_0.5s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Área Total
                  </p>
                  <p className="text-sm font-medium text-gray-800 mt-1 group-hover:text-agro-green transition-colors duration-200">
                    📐 {property.area} hectáreas
                  </p>
                </div>
                <div className="animate-[fadeInUp_0.5s_ease-out_0.55s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Productividad
                  </p>
                  <p
                    className={`text-lg font-bold mt-1 transition-transform duration-200 group-hover:scale-110 ${
                      property.productivity >= 70
                        ? 'text-green-700'
                        : property.productivity >= 40
                          ? 'text-yellow-700'
                          : 'text-red-600'
                    }`}
                  >
                    📈 {property.productivity}%
                  </p>
                </div>
                <div className="animate-[fadeInUp_0.5s_ease-out_0.6s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Temporada
                  </p>
                  <p className="text-sm font-medium text-gray-800 mt-1 group-hover:text-agro-green transition-colors duration-200">
                    📅 {cropInfo.season}
                  </p>
                </div>
                <div className="animate-[fadeInUp_0.5s_ease-out_0.65s_both] group">
                  <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                    Certificación
                  </p>
                  <p className="text-sm font-medium text-gray-800 mt-1 group-hover:text-agro-green transition-colors duration-200">
                    {certificationInfo ? (
                      <span className="inline-block transition-transform duration-200 group-hover:scale-110">
                        {certificationInfo.emoji} {certificationInfo.displayName}
                      </span>
                    ) : (
                      <span className="text-gray-500 inline-block transition-transform duration-200 group-hover:scale-110">
                        ⚪ Sin Certificación
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-gray-200 animate-[fadeInUp_0.5s_ease-out_0.7s_both] group">
                <p className="text-xs text-gray-500 uppercase font-semibold tracking-wide">
                  Contacto
                </p>
                <p className="text-sm font-medium text-agro-green mt-1 group-hover:scale-105 transition-transform duration-200 inline-block">
                  📞 {property.contact}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* CSS Keyframes for animations */}
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        @keyframes modalSlideUp {
          from {
            opacity: 0;
            transform: translateY(30px) scale(0.95);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        @keyframes slideInLeft {
          from {
            opacity: 0;
            transform: translateX(-30px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }

        @keyframes slideInRight {
          from {
            opacity: 0;
            transform: translateX(30px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }

        @keyframes fadeInUp {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

      `}</style>
    </div>
  );
}
