// src/models/user.js
module.exports = (sequelize, DataTypes) => {
  const User = sequelize.define(
    'User',
    {
      id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },

      first_name: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },

      last_name: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },

      full_name: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },

      email: {
        type: DataTypes.STRING(150),
        allowNull: false,
        unique: true,
        set(value) {
          this.setDataValue('email', typeof value === 'string' ? value.trim().toLowerCase() : value);
        },
      },

      phone: {
        type: DataTypes.STRING(50),
        allowNull: true,
      },

      password_hash: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      role: {
        type: DataTypes.ENUM('user', 'organizer', 'admin'),
        allowNull: false,
        defaultValue: 'user',
      },

      is_verified: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },

      city_id: {
        type: DataTypes.INTEGER,
        allowNull: true,
      },

      profile_image: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      reset_code: {
        type: DataTypes.STRING(10),
        allowNull: true,
      },

      reset_code_expiry: {
        type: DataTypes.DATE,
        allowNull: true,
      },

      status: {
        type: DataTypes.ENUM('active', 'suspended', 'deleted'),
        allowNull: false,
        defaultValue: 'active',
      },

      token_version: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },

      mfa_enabled: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },

      mfa_secret: {
        type: DataTypes.STRING(128),
        allowNull: true,
      },
    },
    {
      tableName: 'user',
      timestamps: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    }
  );
  User.associate = (models) => {
    User.hasMany(models.Comment, {
      foreignKey: 'user_id',
      as: 'comments',
    });
  };
  // Defense-in-depth: never accidentally serialize sensitive auth columns in API JSON.
  User.prototype.toJSON = function toJSON() {
    const values = { ...this.get() };
    delete values.password_hash;
    delete values.reset_code;
    delete values.reset_code_expiry;
    delete values.mfa_secret;
    delete values.token_version;
    return values;
  };
  return User;
};
