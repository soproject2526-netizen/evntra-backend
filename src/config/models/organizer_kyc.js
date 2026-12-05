
module.exports = (sequelize, DataTypes) => {
  const OrganizerKYC = sequelize.define(
    "OrganizerKYC",
    {
      id: {
        type: DataTypes.BIGINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },

      // Match the actual user.id / organizer_id database type.
      organizer_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        unique: true,
      },

      // These fields store Cloudinary public_id values, NOT public URLs.
      aadhar_document: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },

      aadhar_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      pan_document: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },

      pan_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      verification_video: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },

      verification_video_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      status: {
        type: DataTypes.ENUM("pending", "approved", "rejected"),
        allowNull: false,
        defaultValue: "pending",
      },

      rejection_reason: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      verified_by: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: true,
      },

      verified_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: "organizer_kyc",
      timestamps: true,
      underscored: true,
    }
  );

  return OrganizerKYC;
};
