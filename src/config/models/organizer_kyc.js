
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

      // Kept nullable for legacy rows; the current organizer application flow
      // does not collect or store government ID documents or videos.
      aadhar_document: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      aadhar_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      pan_document: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      pan_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      verification_video: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      verification_video_format: {
        type: DataTypes.STRING(20),
        allowNull: true,
      },

      verification_method: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: "application",
      },

      business_name: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      organizer_type: {
        type: DataTypes.STRING(30),
        allowNull: true,
      },

      terms_accepted_at: {
        type: DataTypes.DATE,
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
