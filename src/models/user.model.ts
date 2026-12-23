import bcrypt from "bcryptjs";
import mongoose, { type Document, type Model, Schema } from "mongoose";

export const USER_ROLES = ["Customer", "operator", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  profileImage?: string;
  phone?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  licenseDocumentUrl?: string;
  experienceYears?: number;
  isVerified?: boolean;
  rejectionReason?: string;
  isSuspended: boolean;
  resetPasswordTokenHash?: string;
  resetPasswordExpiresAt?: Date;
  createdAt: Date;
}

export interface ComputedProviderRating {
  averageRating: number | null;
  reviewCount: number;
}

export interface PublicProvider {
  id: string;
  name: string;
  profileImage?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  licenseDocumentUrl?: string;
  experienceYears?: number;
  isVerified: boolean;
  averageRating: number | null;
  reviewCount: number;
  createdAt: Date;
}

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  profileImage?: string;
  phone?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  licenseDocumentUrl?: string;
  experienceYears?: number;
  isVerified?: boolean;
  rejectionReason?: string;
  isSuspended: boolean;
  resetPasswordTokenHash?: string;
  resetPasswordExpiresAt?: Date;
  createdAt: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
  toPublicUser(): PublicUser;
  toPublicProvider(ratingStats?: ComputedProviderRating): PublicProvider;
}

const SALT_ROUNDS = 10;

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: "Customer",
    },
    profileImage: {
      type: String,
      trim: true,
      default: undefined,
    },
    phone: {
      type: String,
      trim: true,
      default: undefined,
    },
    bio: {
      type: String,
      trim: true,
      default: undefined,
    },
    // Provider / Operator profile fields (kept undefined for Customers and admins)
    department: {
      type: String,
      trim: true,
      default: undefined,
    },
    clinic: {
      type: String,
      trim: true,
      default: undefined,
    },
    consultationFee: {
      type: Number,
      min: [0, "Consultation fee cannot be negative"],
      default: undefined,
    },
    location: {
      type: String,
      trim: true,
      default: undefined,
    },
    licenseNumber: {
      type: String,
      trim: true,
      default: undefined,
    },
    licenseDocumentUrl: {
      type: String,
      trim: true,
      default: undefined,
    },
    experienceYears: {
      type: Number,
      min: [0, "Years of experience cannot be negative"],
      max: [80, "Years of experience is unrealistic"],
      default: undefined,
    },
    isVerified: {
      type: Boolean,
      default: undefined,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: undefined,
    },
    isSuspended: {
      type: Boolean,
      default: false,
    },
    resetPasswordTokenHash: {
      type: String,
      select: false,
      default: undefined,
    },
    resetPasswordExpiresAt: {
      type: Date,
      select: false,
      default: undefined,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.password;
        return ret;
      },
    },
    toObject: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.password;
        return ret;
      },
    },
  }
);

userSchema.pre("save", async function prepareUserDocument() {
  if (this.role === "operator") {
    if (this.isVerified === undefined) {
      this.isVerified = false;
    }
  } else {
    this.department = undefined;
    this.clinic = undefined;
    this.consultationFee = undefined;
    this.location = undefined;
    this.licenseNumber = undefined;
    this.licenseDocumentUrl = undefined;
    this.experienceYears = undefined;
    this.isVerified = undefined;
  }

  if (!this.isModified("password")) {
    return;
  }

  this.password = await bcrypt.hash(this.password, SALT_ROUNDS);
});

userSchema.methods.comparePassword = async function comparePassword(
  candidatePassword: string
): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.toPublicUser = function toPublicUser(): PublicUser {
  const result: PublicUser = {
    id: String(this._id),
    name: this.name,
    email: this.email,
    role: this.role,
    isSuspended: Boolean(this.isSuspended),
    createdAt: this.createdAt,
  };

  if (this.profileImage) result.profileImage = this.profileImage;
  if (this.phone) result.phone = this.phone;
  if (this.bio) result.bio = this.bio;

  if (this.role === "operator") {
    if (this.department) result.department = this.department;
    if (this.clinic) result.clinic = this.clinic;
    if (typeof this.consultationFee === "number") {
      result.consultationFee = this.consultationFee;
    }
    if (this.location) result.location = this.location;
    if (this.licenseNumber) result.licenseNumber = this.licenseNumber;
    if (this.licenseDocumentUrl) {
      result.licenseDocumentUrl = this.licenseDocumentUrl;
    }
    if (typeof this.experienceYears === "number") {
      result.experienceYears = this.experienceYears;
    }
    result.isVerified = Boolean(this.isVerified);
    if (this.rejectionReason) result.rejectionReason = this.rejectionReason;
  }

  return result;
};

userSchema.methods.toPublicProvider = function toPublicProvider(
  ratingStats?: ComputedProviderRating
): PublicProvider {
  const result: PublicProvider = {
    id: String(this._id),
    name: this.name,
    isVerified: Boolean(this.isVerified),
    averageRating: ratingStats ? ratingStats.averageRating : null,
    reviewCount: ratingStats ? ratingStats.reviewCount : 0,
    createdAt: this.createdAt,
  };

  if (this.profileImage) result.profileImage = this.profileImage;
  if (this.bio) result.bio = this.bio;
  if (this.department) result.department = this.department;
  if (this.clinic) result.clinic = this.clinic;
  if (typeof this.consultationFee === "number") {
    result.consultationFee = this.consultationFee;
  }
  if (this.location) result.location = this.location;
  if (this.licenseNumber) result.licenseNumber = this.licenseNumber;
  if (typeof this.experienceYears === "number") {
    result.experienceYears = this.experienceYears;
  }

  return result;
};

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser> | undefined) ||
  mongoose.model<IUser>("User", userSchema);
