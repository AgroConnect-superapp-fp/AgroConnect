import { randomUUID } from 'node:crypto';
import {
  DocumentAlreadyExistsError,
  EmailAlreadyExistsError,
  InvalidDataError,
  PhoneAlreadyExistsError,
  RoleNotAllowedError,
  RoleNotFoundError,
} from '../../domain/errors/AuthErrors';
import { Email } from '../../domain/value-objects/Email';
import { Password } from '../../domain/value-objects/Password';
import { Documento } from '../../domain/value-objects/Documento';
import { Celular } from '../../domain/value-objects/Celular';
import type { User, PublicUserProfile } from '../../domain/entities/User';
import { ProducerProfile } from '../../domain/entities/ProducerProfile';
import { TransporterProfile } from '../../domain/entities/TransporterProfile';
import type { UserRepository } from '../../domain/interfaces/UserRepository';
import type { PasswordHasher } from '../../domain/interfaces/PasswordHasher';
import type { RegisterUserInput } from '../dtos/authDtos';

export interface RegisterUserResult {
  user: PublicUserProfile;
}

export class RegisterUserUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async execute(input: RegisterUserInput): Promise<RegisterUserResult> {
    const fullName = input.nombre.trim();
    if (fullName.length < 3) {
      throw new InvalidDataError('El nombre completo debe tener al menos 3 caracteres');
    }

    const email = Email.create(input.correo);
    const password = Password.create(input.password);
    const document = Documento.create(input.documento);
    const phone = Celular.create(input.celular);

    if (!input.aceptaTratamientoDatos) {
      throw new InvalidDataError(
        'Debe autorizar el tratamiento de datos personales (Ley 1581 de 2012)',
      );
    }

    const role = await this.userRepository.findRoleByName(input.rol);
    if (!role) {
      throw new RoleNotFoundError(input.rol);
    }

    if (!role.isSelfRegistrable()) {
      throw new RoleNotAllowedError(role.name);
    }

    if (role.requiresProducerProfile() && !input.finca) {
      throw new InvalidDataError('El rol productor requiere los datos de la finca');
    }

    if (role.requiresCompanyProfile() && !input.empresa) {
      throw new InvalidDataError('El rol de empresa requiere los datos de la empresa');
    }

    if (role.requiresTransporterProfile() && !input.transportista) {
      throw new InvalidDataError('El rol de transportista requiere los datos del vehículo');
    }

    const userId = randomUUID();

    if (role.requiresProducerProfile() && input.finca) {
      // Valida la finca (nombre, vereda y coordenadas dentro de Colombia) antes de
      // consultar la base: una ubicación fuera del país se rechaza con un 422.
      ProducerProfile.create({
        id: randomUUID(),
        userId,
        farmName: input.finca.nombre,
        municipality: input.finca.municipio,
        village: input.finca.vereda,
        latitude: input.finca.latitud,
        longitude: input.finca.longitud,
      });
    }

    let transporterProfile;

    if (role.requiresTransporterProfile() && input.transportista) {
      const soatExpiresAt = new Date(`${input.transportista.soatVence}T00:00:00.000Z`);
      const licenseExpiresAt = new Date(`${input.transportista.licenciaVence}T00:00:00.000Z`);

      if (Number.isNaN(soatExpiresAt.getTime()) || Number.isNaN(licenseExpiresAt.getTime())) {
        throw new InvalidDataError('Las fechas del SOAT y la licencia no son válidas');
      }

      const profile = TransporterProfile.create({
        id: randomUUID(),
        userId,
        vehicleType: input.transportista.tipoVehiculo,
        plate: input.transportista.placa,
        capacityKg: input.transportista.capacidadKg,
        coverageMunicipalities: input.transportista.cobertura,
        coldChain: input.transportista.cadenaFrio,
        soatExpiresAt,
        licenseExpiresAt,
      });

      transporterProfile = {
        vehicleType: profile.vehicleType,
        plate: profile.plate,
        capacityKg: profile.capacityKg,
        coverageMunicipalities: profile.coverageMunicipalities,
        coldChain: profile.coldChain,
        soatExpiresAt: profile.soatExpiresAt,
        licenseExpiresAt: profile.licenseExpiresAt,
      };
    }

    const [existingEmail, existingDocument, existingPhone] = await Promise.all([
      this.userRepository.findByEmail(email.value),
      this.userRepository.findByDocument(document.value),
      this.userRepository.findByPhone(phone.value),
    ]);

    if (existingEmail) {
      throw new EmailAlreadyExistsError();
    }

    if (existingDocument) {
      throw new DocumentAlreadyExistsError();
    }

    if (existingPhone) {
      throw new PhoneAlreadyExistsError();
    }

    const passwordHash = await this.passwordHasher.hash(password.value);

    const user: User = await this.userRepository.register({
      user: {
        id: userId,
        fullName,
        document: document.value,
        email: email.value,
        phone: phone.value,
        passwordHash,
        roleId: role.id,
        roleName: role.name,
        acceptsDataProcessing: true,
      },
      producerProfile:
        role.requiresProducerProfile() && input.finca
          ? {
              farmName: input.finca.nombre,
              municipality: input.finca.municipio,
              village: input.finca.vereda,
              latitude: input.finca.latitud,
              longitude: input.finca.longitud,
            }
          : undefined,
      companyProfile:
        role.requiresCompanyProfile() && input.empresa
          ? {
              companyName: input.empresa.razonSocial,
              nit: input.empresa.nit,
              address: input.empresa.direccion,
              companyType: input.empresa.tipoEmpresa,
              department: input.empresa.departamento,
              municipality: input.empresa.municipio,
            }
          : undefined,
      transporterProfile,
    });

    return {
      user: user.toPublicProfile(),
    };
  }
}
